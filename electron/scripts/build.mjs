import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const electronDir = path.resolve(here, "..");
const repoRoot = path.resolve(electronDir, "..");

export function commandExists(
  command,
  { platform = process.platform, spawn = spawnSync } = {},
) {
  const probe = spawn(platform === "win32" ? "where" : "which", [command], {
    stdio: "ignore",
  });
  return probe.status === 0;
}

export function value(name, fallback, args = process.argv.slice(2)) {
  const hit = args.find((arg) => arg.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
}

export function hostOs(platform = process.platform) {
  return platform === "win32" ? "win" : platform === "darwin" ? "mac" : "linux";
}

export function hostArch(arch = process.arch) {
  return arch === "arm64" ? "arm64" : "x64";
}

export function parseOptions({
  args = process.argv.slice(2),
  platform = process.platform,
  arch = process.arch,
  spawn = spawnSync,
} = {}) {
  const dirOnly = args.includes("--dir");
  const os = value("os", hostOs(platform), args);
  const targetArch = value("arch", hostArch(arch), args);

  if (!["linux", "win", "mac"].includes(os)) {
    throw new Error(`Unknown --os="${os}". Use linux, win or mac.`);
  }
  if (!["x64", "arm64"].includes(targetArch)) {
    throw new Error(`Unknown --arch="${targetArch}". Use x64 or arm64.`);
  }
  if (os === "win" && targetArch !== "x64") {
    throw new Error("Windows installers are x64 only (Bun has no Windows arm64 runtime).");
  }
  if (os === "mac" && platform !== "darwin") {
    throw new Error("macOS dmg installers must be built on macOS.");
  }
  if (
    os === "win" &&
    platform !== "win32" &&
    !commandExists("wine", { platform, spawn })
  ) {
    throw new Error(
      "The Windows NSIS installer needs wine when built on Linux. Build on Windows " +
        "or install wine first.",
    );
  }

  const desktopTarget =
    os === "mac"
      ? targetArch === "arm64"
        ? "mac"
        : "mac-x64"
      : os === "linux" && targetArch === "arm64"
        ? "linux-arm64"
        : os;

  return { dirOnly, os, arch: targetArch, desktopTarget };
}

export function run(
  command,
  commandArgs,
  cwd,
  {
    platform = process.platform,
    env = process.env,
    spawn = spawnSync,
    log = console.log,
  } = {},
) {
  log(`\n▸ ${command} ${commandArgs.join(" ")}`);
  const shell = platform === "win32";
  const executable = shell && command.includes(" ") ? `"${command}"` : command;
  const result = spawn(executable, commandArgs, {
    cwd,
    stdio: "inherit",
    env,
    shell,
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`${command} ${commandArgs.join(" ")} exited with code ${result.status}`);
  }
}

export function main({
  args = process.argv.slice(2),
  platform = process.platform,
  arch = process.arch,
  env = process.env,
  spawn = spawnSync,
  log = console.log,
} = {}) {
  const { dirOnly, os, arch: targetArch, desktopTarget } = parseOptions({
    args,
    platform,
    arch,
    spawn,
  });

  run(
    env.BUN || "bun",
    ["desktop/build.ts", `--target=${desktopTarget}`],
    repoRoot,
    { platform, env, spawn, log },
  );

  const builder = path.join(
    electronDir,
    "node_modules",
    ".bin",
    platform === "win32" ? "electron-builder.cmd" : "electron-builder",
  );
  const builderArgs = [`--${os}`, `--${targetArch}`];
  if (dirOnly) {
    builderArgs.push("--dir");
  }

  run(builder, builderArgs, electronDir, { platform, env, spawn, log });
}

const isMain = process.argv[1]
  ? path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
  : false;
if (isMain) main();
