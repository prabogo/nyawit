"use strict";


const { app, BrowserWindow, dialog, ipcMain, Menu, shell } = require("electron");
const childProcess = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const repoRoot = path.join(__dirname, "..");

function isMac() {
  return process.platform === "darwin";
}

function webPort() {
  return Number(process.env.NYAWIT_WEB_PORT || 39218);
}

function portalUrl() {
  return `http://127.0.0.1:${webPort()}`;
}

function smokeEnabled() {
  return process.env.NYAWIT_ELECTRON_SMOKE === "1";
}

function smokeWindowEnabled() {
  return process.env.NYAWIT_ELECTRON_SMOKE_WINDOW === "1";
}

function configureGpu() {
  if (smokeEnabled() || process.env.NYAWIT_ELECTRON_DISABLE_GPU === "1") {
    app.disableHardwareAcceleration();
    app.commandLine.appendSwitch("disable-gpu");
  }
}

let stack = null;
let mainWindow = null;
let shuttingDown = false;
let stackFailure = null;
let resolveReady;
let rejectReady;

const MAX_RECENT_LINES = 60;
let recentLines = [];
let transcript = "";

function makeReadyPromise() {
  return new Promise((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
}

let stackReady = makeReadyPromise();

function resetState() {
  stack = null;
  mainWindow = null;
  shuttingDown = false;
  stackFailure = null;
  resolveReady = undefined;
  rejectReady = undefined;
  recentLines = [];
  transcript = "";
  stackReady = makeReadyPromise();
}

function recordOutput(line) {
  const trimmed = line.trimEnd();
  if (trimmed.length > 0) {
    recentLines.push(trimmed);
    if (recentLines.length > MAX_RECENT_LINES) {
      recentLines.shift();
    }
  }
  transcript += `${line}\n`;
  if (transcript.length > 256 * 1024) {
    transcript = transcript.slice(-128 * 1024);
  }
}

function persistLog() {
  try {
    const file = path.join(app.getPath("userData"), "desktop.log");
    fs.writeFileSync(file, transcript);
    return file;
  } catch {
    return null;
  }
}

function failureDetail() {
  const interesting = recentLines.filter((line) =>
    /"level":"error"|exited|already in use|not found|failed|cannot find|error/i.test(
      line,
    ),
  );
  return (interesting.length > 0 ? interesting : recentLines).slice(-8).join("\n");
}

function orchestratorCommand() {
  if (process.env.NYAWIT_ORCHESTRATOR) {
    return { cmd: process.env.NYAWIT_ORCHESTRATOR, args: [], cwd: repoRoot };
  }

  const name =
    process.platform === "win32" ? "nyawit-orchestrator.exe" : "nyawit-orchestrator";

  const packaged = path.join(
    process.resourcesPath || "",
    "desktop",
    "dist",
    "bin",
    name,
  );
  if (app.isPackaged && fs.existsSync(packaged)) {
    return { cmd: packaged, args: [], cwd: path.dirname(packaged) };
  }

  const built = path.join(repoRoot, "desktop", "dist", "bin", name);
  if (fs.existsSync(built)) {
    return { cmd: built, args: [], cwd: path.dirname(built) };
  }

  return { cmd: "bun", args: ["desktop/orchestrator.ts"], cwd: repoRoot };
}

function forward(stream, target) {
  let pending = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk) => {
    try {
      target?.write?.(chunk);
    } catch {
    }
    pending += chunk;
    let newline = pending.indexOf("\n");
    while (newline >= 0) {
      handleLine(pending.slice(0, newline));
      pending = pending.slice(newline + 1);
      newline = pending.indexOf("\n");
    }
  });
  stream.on("end", () => {
    if (pending.length > 0) {
      handleLine(pending);
      pending = "";
    }
  });
}

function handleLine(line) {
  recordOutput(line);
  if (line.includes("desktop is ready")) {
    resolveReady();
  }
}

function startStack() {
  const { cmd, args, cwd } = orchestratorCommand();
  const banner = `[nyawit] starting ${cmd} ${args.join(" ")}`.trim();
  console.log(banner);
  recordOutput(banner);

  stack = childProcess.spawn(cmd, args, {
    cwd,
    env: process.env,
    stdio: ["ignore", "pipe", "pipe"],
    detached: process.platform !== "win32",
  });

  forward(stack.stdout, process.stdout);
  forward(stack.stderr, process.stderr);

  stack.on("error", (error) => {
    stackFailure = error;
    const logFile = persistLog();
    const message = `${error.message}${
      logFile ? `\n\nFull log: ${logFile}` : ""
    }`;
    rejectReady(error);
    dialog.showErrorBox("Nyawit could not start", message);
    app.quit();
  });

  stack.on("exit", (code, signal) => {
    if (!shuttingDown) {
      const summary = `The local stack exited (code ${code ?? "null"}, signal ${
        signal ?? "none"
      }).`;
      const detail = failureDetail();
      const logFile = persistLog();
      const message = [
        summary,
        detail,
        logFile ? `Full log: ${logFile}` : "",
      ]
        .filter((part) => part.length > 0)
        .join("\n\n");

      stackFailure = new Error(message);
      rejectReady(stackFailure);
      dialog.showErrorBox("Nyawit stopped", message);
      app.quit();
    }
  });
}

function stopStack() {
  if (!stack || shuttingDown) {
    return;
  }
  shuttingDown = true;

  try {
    if (process.platform === "win32") {
      childProcess.spawn("taskkill", ["/pid", String(stack.pid), "/T", "/F"], { stdio: "ignore" });
    } else if (stack.pid) {
      process.kill(-stack.pid, "SIGTERM");
    }
  } catch {
  }
}

function registerWindowControls() {
  const windowFor = (event) => BrowserWindow.fromWebContents(event.sender);

  ipcMain.handle("window:minimize", (event) => {
    windowFor(event)?.minimize();
  });

  ipcMain.handle("window:toggle-maximize", (event) => {
    const win = windowFor(event);
    if (!win) {
      return false;
    }
    if (win.isMaximized()) {
      win.unmaximize();
    } else {
      win.maximize();
    }
    return win.isMaximized();
  });

  ipcMain.handle("window:close", (event) => {
    windowFor(event)?.close();
  });

  ipcMain.handle("window:is-maximized", (event) =>
    Boolean(windowFor(event)?.isMaximized()),
  );
}

function withTimeout(promise, ms, message) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

async function createWindow() {
  await withTimeout(stackReady, 180000, "The local stack did not become ready");
  const smoke = smokeEnabled();
  const smokeWindow = smokeWindowEnabled();

  if (smoke && !smokeWindow) {
    console.log("[nyawit] smoke: stack is ready");
    stopStack();
    app.quit();
    return;
  }

  const mac = isMac();
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 600,
    title: "Nyawit",
    backgroundColor: "#0a0a0a",
    show: false,
    ...(mac
      ? { titleBarStyle: "hiddenInset", trafficLightPosition: { x: 16, y: 15 } }
      : { frame: false, thickFrame: true, roundedCorners: true }),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: !smoke,
    },
  });

  const sendMaximized = (value) => {
    mainWindow?.webContents.send("window:maximized-changed", value);
  };
  mainWindow.on("maximize", () => sendMaximized(true));
  mainWindow.on("unmaximize", () => sendMaximized(false));
  mainWindow.on("enter-full-screen", () => sendMaximized(true));
  mainWindow.on("leave-full-screen", () => sendMaximized(false));

  mainWindow.once("ready-to-show", () => {
    if (!smoke) {
      mainWindow?.show();
    }
  });
  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });

  try {
    await withTimeout(
      mainWindow.loadURL(portalUrl()),
      smoke ? 30000 : 60000,
      "The portal did not finish loading",
    );
  } catch (error) {
    if (!smoke) {
      throw error;
    }
    console.log(`[nyawit] smoke: portal ready, renderer skipped (${error.message})`);
    mainWindow.destroy();
    stopStack();
    app.quit();
    return;
  }

  if (smoke) {
    console.log("[nyawit] smoke: window loaded the portal");
    stopStack();
    app.quit();
  }
}

function bootstrap() {
  configureGpu();
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
  } else {
    app.on("second-instance", () => {
      if (mainWindow) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
      }
    });

    app.whenReady().then(() => {
      registerWindowControls();
      if (!isMac()) {
        Menu.setApplicationMenu(null);
      }

      startStack();
      createWindow().catch((error) => {
        if (stackFailure) {
          return;
        }
        dialog.showErrorBox("Nyawit could not open", error.message);
        app.quit();
      });

      app.on("activate", () => {
        if (BrowserWindow.getAllWindows().length === 0) {
          createWindow().catch(() => undefined);
        }
      });
    });

    app.on("window-all-closed", () => {
      if (process.platform !== "darwin") {
        app.quit();
      }
    });

    app.on("before-quit", stopStack);
    app.on("will-quit", stopStack);
  }
}

module.exports = {
  bootstrap,
  configureGpu,
  createWindow,
  failureDetail,
  forward,
  handleLine,
  orchestratorCommand,
  persistLog,
  recordOutput,
  registerWindowControls,
  resetState,
  startStack,
  stopStack,
  withTimeout,
};

if (require.main === module || process.type === "browser") bootstrap();
