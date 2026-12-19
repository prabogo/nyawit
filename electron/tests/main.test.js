"use strict";

const { beforeEach, describe, expect, it, mock, spyOn } = require("bun:test");
const path = require("node:path");

const realFs = require("node:fs");
const realChildProcess = require("node:child_process");

const fsState = {
  existsSync: () => false,
  writeFileSync: () => {},
};

spyOn(realFs, "existsSync").mockImplementation((target) =>
  fsState.existsSync(target),
);
spyOn(realFs, "writeFileSync").mockImplementation((...args) =>
  fsState.writeFileSync(...args),
);

const cpState = {
  spawn: () => {
    throw new Error("spawn not configured");
  },
};

spyOn(realChildProcess, "spawn").mockImplementation((...args) =>
  cpState.spawn(...args),
);

const appHandlers = {};
const ipcHandlers = {};
const app = {
  disableHardwareAcceleration: () => {},
  commandLine: { appendSwitch: () => {} },
  requestSingleInstanceLock: () => true,
  quit: () => {},
  isPackaged: false,
  getPath: () => "/tmp/nyawit-user",
  whenReady: () => Promise.resolve(),
  on: (event, handler) => {
    appHandlers[event] = handler;
  },
};

let windowFactory = () => {
  throw new Error("window factory not configured");
};

function BrowserWindow(options) {
  const win = windowFactory(options);
  win.options = options;
  return win;
}

BrowserWindow.fromWebContents = () => null;
BrowserWindow.getAllWindows = () => [];

const dialog = { showErrorBox: () => {} };
const Menu = { setApplicationMenu: () => {} };
const shell = { openExternal: () => {} };
const ipcMain = {
  handle: (channel, handler) => {
    ipcHandlers[channel] = handler;
  },
};

mock.module("electron", () => ({
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  shell,
}));

const main = require("../main.js");

const originalPlatform = process.platform;

function setPlatform(value) {
  Object.defineProperty(process, "platform", {
    value,
    configurable: true,
    writable: true,
    enumerable: true,
  });
}

function flush() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function makeStream() {
  const handlers = {};
  const stream = {
    encoding: null,
    setEncoding(value) {
      stream.encoding = value;
    },
    on(event, handler) {
      (handlers[event] ||= []).push(handler);
      return stream;
    },
    emit(event, payload) {
      for (const handler of handlers[event] || []) {
        handler(payload);
      }
    },
  };
  return stream;
}

function makeChild(pid = 4242) {
  const handlers = {};
  const child = {
    pid,
    stdout: makeStream(),
    stderr: makeStream(),
    on(event, handler) {
      (handlers[event] ||= []).push(handler);
      return child;
    },
    emit(event, ...args) {
      for (const handler of handlers[event] || []) {
        handler(...args);
      }
    },
  };
  return child;
}

function makeWindow(behavior = {}) {
  const handlers = {};
  const sent = [];
  const win = {
    options: null,
    sent,
    shown: false,
    destroyed: false,
    minimized: false,
    maximized: false,
    focused: false,
    restored: false,
    closed: false,
    minimizeCalled: false,
    loadURLCalls: [],
    openHandler: null,
    webContents: {
      send: (...args) => {
        sent.push(args);
      },
      setWindowOpenHandler: (handler) => {
        win.openHandler = handler;
      },
    },
    on(event, handler) {
      (handlers[event] ||= []).push(handler);
      return win;
    },
    once(event, handler) {
      (handlers[`once:${event}`] ||= []).push(handler);
      return win;
    },
    emit(event, ...args) {
      for (const handler of handlers[event] || []) {
        handler(...args);
      }
    },
    emitOnce(event, ...args) {
      for (const handler of handlers[`once:${event}`] || []) {
        handler(...args);
      }
    },
    loadURL(url) {
      win.loadURLCalls.push(url);
      if (behavior.loadURL) {
        return behavior.loadURL(url);
      }
      return Promise.resolve();
    },
    show() {
      win.shown = true;
    },
    destroy() {
      win.destroyed = true;
    },
    minimize() {
      win.minimizeCalled = true;
      win.minimized = true;
    },
    isMinimized() {
      return win.minimized;
    },
    restore() {
      win.restored = true;
      win.minimized = false;
    },
    focus() {
      win.focused = true;
    },
    isMaximized() {
      return win.maximized;
    },
    maximize() {
      win.maximized = true;
    },
    unmaximize() {
      win.maximized = false;
    },
    close() {
      win.closed = true;
    },
  };
  return win;
}

beforeEach(() => {
  for (const key of Object.keys(appHandlers)) {
    delete appHandlers[key];
  }
  for (const key of Object.keys(ipcHandlers)) {
    delete ipcHandlers[key];
  }
  setPlatform(originalPlatform);
  for (const key of [
    "NYAWIT_ELECTRON_SMOKE",
    "NYAWIT_ELECTRON_SMOKE_WINDOW",
    "NYAWIT_ELECTRON_DISABLE_GPU",
    "NYAWIT_ORCHESTRATOR",
    "NYAWIT_WEB_PORT",
  ]) {
    delete process.env[key];
  }
  delete process.resourcesPath;
  app.disableHardwareAcceleration = mock(() => {});
  app.commandLine.appendSwitch = mock(() => {});
  app.requestSingleInstanceLock = mock(() => true);
  app.quit = mock(() => {});
  app.isPackaged = false;
  app.getPath = mock(() => "/tmp/nyawit-user");
  app.whenReady = mock(() => Promise.resolve());
  app.on = mock((event, handler) => {
    appHandlers[event] = handler;
  });
  BrowserWindow.fromWebContents = mock(() => null);
  BrowserWindow.getAllWindows = mock(() => []);
  dialog.showErrorBox = mock(() => {});
  Menu.setApplicationMenu = mock(() => {});
  shell.openExternal = mock(() => {});
  ipcMain.handle = mock((channel, handler) => {
    ipcHandlers[channel] = handler;
  });
  windowFactory = (options) => makeWindow(options);
  fsState.existsSync = mock(() => false);
  fsState.writeFileSync = mock(() => {});
  cpState.spawn = mock(() => {
    throw new Error("spawn not configured");
  });
  main.resetState();
});

describe("electron main helpers", () => {
  it("disables GPU acceleration for smoke or GPU-disabled runs", () => {
    main.configureGpu();
    expect(app.disableHardwareAcceleration).not.toHaveBeenCalled();

    process.env.NYAWIT_ELECTRON_SMOKE = "1";
    main.configureGpu();
    expect(app.disableHardwareAcceleration).toHaveBeenCalledTimes(1);
    expect(app.commandLine.appendSwitch).toHaveBeenCalledWith("disable-gpu");

    delete process.env.NYAWIT_ELECTRON_SMOKE;
    process.env.NYAWIT_ELECTRON_DISABLE_GPU = "1";
    main.configureGpu();
    expect(app.disableHardwareAcceleration).toHaveBeenCalledTimes(2);
  });

  it("records output, keeps recent lines and persists bounded logs", () => {
    main.recordOutput("");
    for (let i = 0; i < 65; i++) {
      main.recordOutput(`line ${i}\n`);
    }
    const detail = main.failureDetail();
    expect(detail.startsWith("line 57")).toBe(true);
    expect(detail.endsWith("line 64")).toBe(true);

    main.resetState();
    main.recordOutput('{"level":"error","message":"boom"}');
    main.recordOutput("noise");
    expect(main.failureDetail()).toBe('{"level":"error","message":"boom"}');

    main.recordOutput("x".repeat(300 * 1024));
    let written = "";
    fsState.writeFileSync = mock((file, content) => {
      written = content;
    });
    expect(main.persistLog()).toBe("/tmp/nyawit-user/desktop.log");
    expect(written.length).toBe(128 * 1024);
    expect(fsState.writeFileSync).toHaveBeenCalledWith(
      "/tmp/nyawit-user/desktop.log",
      written,
    );

    fsState.writeFileSync = mock(() => {
      throw new Error("disk full");
    });
    expect(main.persistLog()).toBeNull();
  });

  it("forwards output streams and ignores write failures", () => {
    const stream = makeStream();
    const writes = [];
    main.forward(stream, { write: (chunk) => writes.push(chunk) });
    expect(stream.encoding).toBe("utf8");
    stream.emit("data", "first\nsecond\npartial");
    stream.emit("end");
    expect(writes).toEqual(["first\nsecond\npartial"]);

    const failing = makeStream();
    main.forward(failing, {
      write: () => {
        throw new Error("pipe closed");
      },
    });
    failing.emit("data", "discarded\n");
    failing.emit("end");

    const detached = makeStream();
    main.forward(detached, null);
    detached.emit("data", "no target\n");
  });

  it("resolves and rejects promises with a timeout", async () => {
    await expect(
      main.withTimeout(Promise.resolve("ok"), 100, "timed out"),
    ).resolves.toBe("ok");
    await expect(
      main.withTimeout(Promise.reject(new Error("failed")), 100, "timed out"),
    ).rejects.toThrow("failed");
    await expect(
      main.withTimeout(new Promise(() => {}), 1, "timed out"),
    ).rejects.toThrow("timed out");
  });

  it("resolves orchestrator commands from env, packaged, built and fallback paths", () => {
    const repoCwd = path.resolve(__dirname, "..", "..");
    expect(main.orchestratorCommand()).toEqual({
      cmd: "bun",
      args: ["desktop/orchestrator.ts"],
      cwd: repoCwd,
    });

    process.env.NYAWIT_ORCHESTRATOR = "/opt/nyawit-orchestrator";
    expect(main.orchestratorCommand()).toEqual({
      cmd: "/opt/nyawit-orchestrator",
      args: [],
      cwd: repoCwd,
    });
    delete process.env.NYAWIT_ORCHESTRATOR;

    process.resourcesPath = "/app/resources";
    app.isPackaged = true;
    fsState.existsSync = mock((target) =>
      target.startsWith("/app/resources/desktop/dist/bin/"),
    );
    const packaged = main.orchestratorCommand();
    expect(packaged).toEqual({
      cmd: path.join(
        "/app/resources",
        "desktop",
        "dist",
        "bin",
        "nyawit-orchestrator",
      ),
      args: [],
      cwd: path.join(
        "/app/resources",
        "desktop",
        "dist",
        "bin",
      ),
    });

    app.isPackaged = false;
    const builtPath = path.join(
      repoCwd,
      "desktop",
      "dist",
      "bin",
      "nyawit-orchestrator",
    );
    fsState.existsSync = mock((target) => target === builtPath);
    expect(main.orchestratorCommand()).toEqual({
      cmd: builtPath,
      args: [],
      cwd: path.dirname(builtPath),
    });

    setPlatform("win32");
    fsState.existsSync = mock((target) =>
      target.endsWith("nyawit-orchestrator.exe"),
    );
    expect(main.orchestratorCommand().cmd.endsWith("nyawit-orchestrator.exe")).toBe(
      true,
    );
  });
});

describe("electron stack and windows", () => {
  it("starts the stack, forwards output and respects the configured orchestrator", async () => {
    const child = makeChild(4242);
    const spawnMock = mock(() => child);
    cpState.spawn = spawnMock;
    const stdoutWrite = spyOn(process.stdout, "write").mockImplementation(() => true);
    const stderrWrite = spyOn(process.stderr, "write").mockImplementation(() => true);
    const logSpy = spyOn(console, "log").mockImplementation(() => {});
    try {
      main.startStack();
      expect(spawnMock).toHaveBeenCalledTimes(1);
      const call = spawnMock.mock.calls[0];
      expect(call[0]).toBe("bun");
      expect(call[1]).toEqual(["desktop/orchestrator.ts"]);
      expect(call[2].cwd).toBe(path.resolve(__dirname, "..", ".."));
      expect(call[2].stdio).toEqual(["ignore", "pipe", "pipe"]);
      expect(call[2].detached).toBe(true);
      expect(String(logSpy.mock.calls[0]?.[0])).toContain(
        "[nyawit] starting bun desktop/orchestrator.ts",
      );

      child.stdout.emit("data", "starting\n");
      child.stderr.emit("data", "warning\n");
      expect(stdoutWrite).toHaveBeenCalledWith("starting\n");
      expect(stderrWrite).toHaveBeenCalledWith("warning\n");
      expect(main.failureDetail()).toBe(
        "[nyawit] starting bun desktop/orchestrator.ts\nstarting\nwarning",
      );
    } finally {
      stdoutWrite.mockRestore();
      stderrWrite.mockRestore();
      logSpy.mockRestore();
    }
  });

  it("reports stack spawn errors with and without a persisted log", async () => {
    const child = makeChild();
    cpState.spawn = mock(() => child);
    fsState.writeFileSync = mock(() => {});
    const opening = main.createWindow();
    const handled = opening.catch(() => {});
    main.startStack();
    child.emit("error", new Error("spawn exploded"));
    await handled;
    expect(dialog.showErrorBox).toHaveBeenCalledWith(
      "Nyawit could not start",
      "spawn exploded\n\nFull log: /tmp/nyawit-user/desktop.log",
    );
    expect(app.quit).toHaveBeenCalledTimes(1);

    main.resetState();
    dialog.showErrorBox.mockClear();
    app.quit.mockClear();
    fsState.writeFileSync = mock(() => {
      throw new Error("no log");
    });
    const child2 = makeChild();
    cpState.spawn = mock(() => child2);
    const opening2 = main.createWindow();
    const handled2 = opening2.catch(() => {});
    main.startStack();
    child2.emit("error", new Error("no log"));
    await handled2;
    expect(dialog.showErrorBox).toHaveBeenCalledWith(
      "Nyawit could not start",
      "no log",
    );
    expect(app.quit).toHaveBeenCalledTimes(1);
  });

  it("reports unexpected stack exits and stays quiet during shutdown", async () => {
    const child = makeChild();
    cpState.spawn = mock(() => child);
    fsState.writeFileSync = mock(() => {});
    const opening = main.createWindow();
    const handled = opening.catch(() => {});
    main.recordOutput('{"level":"error","message":"boom"}');
    main.startStack();
    child.emit("exit", 1, null);
    await handled;
    expect(dialog.showErrorBox).toHaveBeenCalledWith(
      "Nyawit stopped",
      expect.stringContaining("The local stack exited (code 1, signal none)."),
    );
    expect(String(dialog.showErrorBox.mock.calls[0]?.[1])).toContain(
      '"level":"error","message":"boom"',
    );
    expect(String(dialog.showErrorBox.mock.calls[0]?.[1])).toContain(
      "Full log: /tmp/nyawit-user/desktop.log",
    );
    expect(app.quit).toHaveBeenCalledTimes(1);

    main.resetState();
    dialog.showErrorBox.mockClear();
    app.quit.mockClear();
    fsState.writeFileSync = mock(() => {
      throw new Error("no log");
    });
    const child2 = makeChild();
    cpState.spawn = mock(() => child2);
    const opening2 = main.createWindow();
    const handled2 = opening2.catch(() => {});
    main.startStack();
    child2.emit("exit", null, "SIGKILL");
    await handled2;
    expect(dialog.showErrorBox).toHaveBeenCalledWith(
      "Nyawit stopped",
      expect.stringContaining("code null, signal SIGKILL"),
    );
    expect(String(dialog.showErrorBox.mock.calls[0]?.[1])).not.toContain(
      "Full log:",
    );
  });

  it("stops the stack once and handles Windows, missing pid and kill failures", () => {
    main.stopStack();

    const child = makeChild(123);
    cpState.spawn = mock(() => child);
    const killSpy = spyOn(process, "kill").mockImplementation(() => true);
    try {
      main.startStack();
      main.stopStack();
      expect(killSpy).toHaveBeenCalledWith(-123, "SIGTERM");
      main.stopStack();
      expect(killSpy).toHaveBeenCalledTimes(1);
      child.emit("exit", 0, null);
      expect(dialog.showErrorBox).not.toHaveBeenCalled();
    } finally {
      killSpy.mockRestore();
    }

    main.resetState();
    setPlatform("win32");
    const winChild = makeChild(456);
    const calls = [];
    cpState.spawn = mock((command, args, options) => {
      calls.push([command, args, options]);
      return winChild;
    });
    main.startStack();
    main.stopStack();
    expect(calls[1]).toEqual([
      "taskkill",
      ["/pid", "456", "/T", "/F"],
      { stdio: "ignore" },
    ]);

    main.resetState();
    setPlatform("linux");
    const noPidChild = makeChild(0);
    cpState.spawn = mock(() => noPidChild);
    main.startStack();
    main.stopStack();

    main.resetState();
    const pidChild = makeChild(99);
    cpState.spawn = mock(() => pidChild);
    const throwingKill = spyOn(process, "kill").mockImplementation(() => {
      throw new Error("kill failed");
    });
    try {
      main.startStack();
      expect(() => main.stopStack()).not.toThrow();
    } finally {
      throwingKill.mockRestore();
    }
  });

  it("registers and handles window control IPC channels", () => {
    main.registerWindowControls();
    expect(Object.keys(ipcHandlers).sort()).toEqual([
      "window:close",
      "window:is-maximized",
      "window:minimize",
      "window:toggle-maximize",
    ]);

    const win = makeWindow();
    BrowserWindow.fromWebContents = mock((sender) => sender.window);
    const event = { sender: { window: win } };
    const emptyEvent = { sender: { window: null } };

    ipcHandlers["window:minimize"](event);
    expect(win.minimizeCalled).toBe(true);
    expect(ipcHandlers["window:toggle-maximize"](event)).toBe(true);
    expect(ipcHandlers["window:toggle-maximize"](event)).toBe(false);
    expect(ipcHandlers["window:is-maximized"](event)).toBe(false);
    win.maximized = true;
    expect(ipcHandlers["window:is-maximized"](event)).toBe(true);
    ipcHandlers["window:close"](event);
    expect(win.closed).toBe(true);

    expect(ipcHandlers["window:toggle-maximize"](emptyEvent)).toBe(false);
    expect(ipcHandlers["window:is-maximized"](emptyEvent)).toBe(false);
    ipcHandlers["window:minimize"](emptyEvent);
    ipcHandlers["window:close"](emptyEvent);
  });

  it("creates the main window, wires events and opens external links", async () => {
    process.env.NYAWIT_WEB_PORT = "40000";
    const win = makeWindow();
    windowFactory = () => win;
    main.handleLine("desktop is ready");
    await main.createWindow();

    expect(win.options.title).toBe("Nyawit");
    expect(win.options.frame).toBe(false);
    expect(win.options.titleBarStyle).toBeUndefined();
    expect(win.options.webPreferences.sandbox).toBe(true);
    expect(win.options.webPreferences.preload).toBe(
      path.join(path.resolve(__dirname, ".."), "preload.js"),
    );
    expect(win.loadURLCalls).toEqual(["http://127.0.0.1:40000"]);

    expect(win.openHandler({ url: "https://example.com" })).toEqual({
      action: "deny",
    });
    expect(shell.openExternal).toHaveBeenCalledWith("https://example.com");

    win.emitOnce("ready-to-show");
    expect(win.shown).toBe(true);

    win.emit("maximize");
    win.emit("unmaximize");
    win.emit("enter-full-screen");
    win.emit("leave-full-screen");
    expect(win.sent).toEqual([
      ["window:maximized-changed", true],
      ["window:maximized-changed", false],
      ["window:maximized-changed", true],
      ["window:maximized-changed", false],
    ]);

    win.emit("closed");
  });

  it("uses mac title bar options and the default portal port", async () => {
    setPlatform("darwin");
    const win = makeWindow();
    windowFactory = () => win;
    main.handleLine("desktop is ready");
    await main.createWindow();
    expect(win.options.titleBarStyle).toBe("hiddenInset");
    expect(win.options.trafficLightPosition).toEqual({ x: 16, y: 15 });
    expect(win.loadURLCalls).toEqual(["http://127.0.0.1:39218"]);
  });

  it("exits after stack readiness in smoke mode without creating a window", async () => {
    process.env.NYAWIT_ELECTRON_SMOKE = "1";
    const child = makeChild(321);
    cpState.spawn = mock(() => child);
    const killSpy = spyOn(process, "kill").mockImplementation(() => true);
    const logSpy = spyOn(console, "log").mockImplementation(() => {});
    try {
      main.startStack();
      main.handleLine("desktop is ready");
      let windowCreated = false;
      windowFactory = () => {
        windowCreated = true;
        return makeWindow();
      };
      await main.createWindow();
      expect(windowCreated).toBe(false);
      expect(killSpy).toHaveBeenCalledWith(-321, "SIGTERM");
      expect(app.quit).toHaveBeenCalledTimes(1);
      expect(
        logSpy.mock.calls.some((call) =>
          String(call[0]).includes("smoke: stack is ready"),
        ),
      ).toBe(true);
    } finally {
      killSpy.mockRestore();
      logSpy.mockRestore();
    }
  });

  it("loads the portal in smoke window mode and shuts down", async () => {
    process.env.NYAWIT_ELECTRON_SMOKE = "1";
    process.env.NYAWIT_ELECTRON_SMOKE_WINDOW = "1";
    const child = makeChild(555);
    cpState.spawn = mock(() => child);
    const killSpy = spyOn(process, "kill").mockImplementation(() => true);
    const logSpy = spyOn(console, "log").mockImplementation(() => {});
    const win = makeWindow();
    windowFactory = () => win;
    try {
      main.startStack();
      main.handleLine("desktop is ready");
      await main.createWindow();
      expect(win.options.webPreferences.sandbox).toBe(false);
      expect(win.loadURLCalls).toEqual(["http://127.0.0.1:39218"]);
      expect(killSpy).toHaveBeenCalledWith(-555, "SIGTERM");
      expect(app.quit).toHaveBeenCalledTimes(1);
      expect(
        logSpy.mock.calls.some((call) =>
          String(call[0]).includes("smoke: window loaded the portal"),
        ),
      ).toBe(true);
      win.emitOnce("ready-to-show");
      expect(win.shown).toBe(false);
    } finally {
      killSpy.mockRestore();
      logSpy.mockRestore();
    }
  });

  it("handles renderer failures in smoke window mode", async () => {
    process.env.NYAWIT_ELECTRON_SMOKE = "1";
    process.env.NYAWIT_ELECTRON_SMOKE_WINDOW = "1";
    const child = makeChild(556);
    cpState.spawn = mock(() => child);
    const killSpy = spyOn(process, "kill").mockImplementation(() => true);
    const logSpy = spyOn(console, "log").mockImplementation(() => {});
    const win = makeWindow({
      loadURL: () => Promise.reject(new Error("renderer failed")),
    });
    windowFactory = () => win;
    try {
      main.startStack();
      main.handleLine("desktop is ready");
      await main.createWindow();
      expect(win.destroyed).toBe(true);
      expect(killSpy).toHaveBeenCalledWith(-556, "SIGTERM");
      expect(app.quit).toHaveBeenCalledTimes(1);
      expect(
        logSpy.mock.calls.some((call) =>
          String(call[0]).includes(
            "smoke: portal ready, renderer skipped (renderer failed)",
          ),
        ),
      ).toBe(true);
    } finally {
      killSpy.mockRestore();
      logSpy.mockRestore();
    }
  });

  it("propagates renderer failures outside smoke mode", async () => {
    const win = makeWindow({
      loadURL: () => Promise.reject(new Error("portal failed")),
    });
    windowFactory = () => win;
    main.handleLine("desktop is ready");
    await expect(main.createWindow()).rejects.toThrow("portal failed");
  });
});

describe("electron bootstrap", () => {
  it("quits when another instance holds the lock", () => {
    app.requestSingleInstanceLock = mock(() => false);
    main.bootstrap();
    expect(app.quit).toHaveBeenCalledTimes(1);
    expect(app.on).not.toHaveBeenCalled();
  });

  it("wires lifecycle events, second-instance focus and activation", async () => {
    setPlatform("linux");
    const child = makeChild(700);
    cpState.spawn = mock(() => child);
    const killSpy = spyOn(process, "kill").mockImplementation(() => true);
    const logSpy = spyOn(console, "log").mockImplementation(() => {});
    const windows = [];
    windowFactory = () => {
      const win = makeWindow();
      windows.push(win);
      return win;
    };
    BrowserWindow.getAllWindows = mock(() => windows);
    try {
      main.bootstrap();
      expect(app.on).toHaveBeenCalledWith("second-instance", expect.any(Function));
      expect(app.on).toHaveBeenCalledWith("window-all-closed", expect.any(Function));
      expect(app.on).toHaveBeenCalledWith("before-quit", main.stopStack);
      expect(app.on).toHaveBeenCalledWith("will-quit", main.stopStack);

      await flush();
      expect(Menu.setApplicationMenu).toHaveBeenCalledWith(null);
      expect(Object.keys(ipcHandlers)).toHaveLength(4);
      expect(typeof appHandlers.activate).toBe("function");

      appHandlers["second-instance"]();
      main.handleLine("desktop is ready");
      await flush();
      await flush();
      expect(windows).toHaveLength(1);
      const win = windows[0];
      expect(win.loadURLCalls).toEqual(["http://127.0.0.1:39218"]);

      appHandlers["second-instance"]();
      expect(win.focused).toBe(true);
      win.minimized = true;
      win.focused = false;
      appHandlers["second-instance"]();
      expect(win.restored).toBe(true);
      expect(win.focused).toBe(true);

      appHandlers.activate();
      await flush();
      expect(windows).toHaveLength(1);

      app.quit.mockClear();
      appHandlers["window-all-closed"]();
      expect(app.quit).toHaveBeenCalledTimes(1);
      setPlatform("darwin");
      appHandlers["window-all-closed"]();
      expect(app.quit).toHaveBeenCalledTimes(1);

      setPlatform("linux");
      BrowserWindow.getAllWindows = mock(() => []);
      windowFactory = () => {
        const bad = makeWindow({
          loadURL: () => Promise.reject(new Error("activate failed")),
        });
        windows.push(bad);
        return bad;
      };
      appHandlers.activate();
      await flush();
      await flush();
      expect(windows).toHaveLength(2);

      appHandlers["before-quit"]();
      expect(killSpy).toHaveBeenCalledWith(-700, "SIGTERM");
    } finally {
      killSpy.mockRestore();
      logSpy.mockRestore();
    }
  });

  it("shows an open error dialog when the window fails without a stack error", async () => {
    cpState.spawn = mock(() => makeChild(701));
    windowFactory = () =>
      makeWindow({
        loadURL: () => Promise.reject(new Error("portal down")),
      });
    main.bootstrap();
    await flush();
    main.handleLine("desktop is ready");
    await flush();
    await flush();
    expect(dialog.showErrorBox).toHaveBeenCalledWith(
      "Nyawit could not open",
      "portal down",
    );
    expect(app.quit).toHaveBeenCalled();
  });

  it("skips the open error dialog when the stack has already failed", async () => {
    const child = makeChild(702);
    cpState.spawn = mock(() => child);
    windowFactory = () => makeWindow();
    main.bootstrap();
    await flush();
    child.emit("error", new Error("stack exploded"));
    await flush();
    await flush();
    expect(dialog.showErrorBox).toHaveBeenCalledTimes(1);
    expect(dialog.showErrorBox).toHaveBeenCalledWith(
      "Nyawit could not start",
      expect.stringContaining("stack exploded"),
    );
    expect(app.quit).toHaveBeenCalled();
  });
});
