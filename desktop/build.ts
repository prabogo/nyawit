import { chmod, copyFile, cp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { arch as hostArch, homedir, platform as hostPlatform } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const dist = join(root, "desktop", "dist");
const bin = join(dist, "bin");

type TargetName = "linux" | "linux-arm64" | "win" | "mac" | "mac-x64";

type Target = {
  platform: NodeJS.Platform;
  arch: "x64" | "arm64";
  bunTarget: string;
  runtimeCache: string;
  exe: string;
};

const targets: Record<TargetName, Target> = {
  linux: {
    platform: "linux",
    arch: "x64",
    bunTarget: "bun-linux-x64",
    runtimeCache: "bun-linux-x64",
    exe: "",
  },
  "linux-arm64": {
    platform: "linux",
    arch: "arm64",
    bunTarget: "bun-linux-arm64",
    runtimeCache: "bun-linux-aarch64",
    exe: "",
  },
  win: {
    platform: "win32",
    arch: "x64",
    bunTarget: "bun-windows-x64",
    runtimeCache: "bun-windows-x64",
    exe: ".exe",
  },
  mac: {
    platform: "darwin",
    arch: "arm64",
    bunTarget: "bun-darwin-arm64",
    runtimeCache: "bun-darwin-aarch64",
    exe: "",
  },
  "mac-x64": {
    platform: "darwin",
    arch: "x64",
    bunTarget: "bun-darwin-x64",
    runtimeCache: "bun-darwin-x64",
    exe: "",
  },
};

function hostTargetName(): TargetName {
  if (hostPlatform() === "win32") {
    return "win";
  }
  if (hostPlatform() === "darwin") {
    return hostArch() === "arm64" ? "mac" : "mac-x64";
  }
  return hostArch() === "arm64" ? "linux-arm64" : "linux";
}

const requested = (process.argv.find((arg) => arg.startsWith("--target="))?.slice("--target=".length) ??
  process.env.NYAWIT_DESKTOP_TARGET ??
  hostTargetName()) as TargetName;

const target = targets[requested];
if (!target) {
  throw new Error(
    `Unknown target "${requested}". Use one of: ${Object.keys(targets).join(", ")}.`,
  );
}

const native = target.platform === hostPlatform() && target.arch === hostArch();
const electronPkg = (await Bun.file(join(root, "electron", "package.json"))
  .json()
  .catch(() => ({}))) as { version?: string };
const version = electronPkg.version ?? "0.1.0";

function step(message: string): void {
  console.log(`\n▸ ${message}`);
}

async function run(cmd: string[], cwd: string): Promise<void> {
  const child = Bun.spawn(cmd, { cwd, stdout: "inherit", stderr: "inherit" });
  const code = await child.exited;
  if (code !== 0) {
    throw new Error(`${cmd.join(" ")} exited with code ${code}`);
  }
}

async function compile(entry: string, name: string, cwd: string, extra: string[] = []): Promise<void> {
  const outfile = join(bin, `${name}${target.exe}`);
  const crossArgs = native ? [] : ["--target", target.bunTarget];
  await run(
    ["bun", "build", "--compile", ...crossArgs, ...extra, entry, "--outfile", outfile],
    cwd,
  );
}

step(`preparing desktop bundle for ${target.platform}/${target.arch}`);
await rm(dist, { recursive: true, force: true });
await mkdir(bin, { recursive: true });

step("building the frontend (standalone)");
await run(["bun", "x", "next", "build"], join(root, "frontend"));

const iconIco = join(root, "frontend", "public", "favicon", "favicon.ico");
const windowsMetadata =
  target.platform === "win32" && hostPlatform() === "win32"
    ? [
        "--windows-title",
        "Nyawit",
        "--windows-publisher",
        "Nyawit",
        "--windows-description",
        "Nyawit local end-to-end testing portal",
        "--windows-version",
        `${version}.0`,
        ...(existsSync(iconIco) ? ["--windows-icon", iconIco] : []),
      ]
    : [];

step("compiling backend");
await compile("backend/src/index.ts", "nyawit-backend", root, windowsMetadata);

step("compiling runner");
await compile("server.ts", "nyawit-runner", join(root, "runner"), [
  "--external",
  "@playwright/test",
  ...windowsMetadata,
]);

step("compiling orchestrator");
await compile("desktop/orchestrator.ts", "nyawit-orchestrator", root, windowsMetadata);

step("copying the Bun runtime");
const runtime = join(bin, target.platform === "win32" ? "bun.exe" : "bun");
if (native) {
  await copyFile(process.execPath, runtime);
} else {
  const cached = join(
    homedir(),
    ".bun",
    "install",
    "cache",
    `${target.runtimeCache}-v${process.versions.bun}`,
  );
  if (!existsSync(cached)) {
    throw new Error(
      `Cross runtime ${target.runtimeCache} v${process.versions.bun} not found at ${cached}. ` +
        `Build the bundle on ${target.platform} instead.`,
    );
  }
  await copyFile(cached, runtime);
}
await chmod(runtime, 0o755).catch(() => undefined);

step("copying PGlite server and its dependencies");
await cp(join(root, "desktop", "db"), join(dist, "db"), {
  recursive: true,
  filter: (source) => !source.endsWith(".tsbuildinfo"),
});

step("copying migrations");
await cp(join(root, "backend", "migrations"), join(dist, "migrations"), {
  recursive: true,
});

step("copying Playwright modules for the generated fixture");
await cp(join(root, "runner", "node_modules"), join(dist, "runner", "node_modules"), {
  recursive: true,
});
await cp(join(root, "runner", "package.json"), join(dist, "runner", "package.json"));

const bundledPlaywrightBin = join(
  dist,
  "runner",
  "node_modules",
  ".bin",
  "playwright",
);
try {
  await rm(bundledPlaywrightBin, { force: true });
  await symlink(join("..", "@playwright", "test", "cli.js"), bundledPlaywrightBin);
} catch {
}

step("copying Next.js standalone server, static assets and public files");
await cp(join(root, "frontend", ".next", "standalone"), join(dist, "frontend"), {
  recursive: true,
});
await cp(join(root, "frontend", ".next", "static"), join(dist, "frontend", ".next", "static"), {
  recursive: true,
});
await cp(join(root, "frontend", "public"), join(dist, "frontend", "public"), {
  recursive: true,
});

await writeFile(
  join(dist, "BUILD.json"),
  JSON.stringify(
    {
      builtAt: new Date().toISOString(),
      bun: process.versions.bun,
      platform: target.platform,
      arch: target.arch,
      target: requested,
    },
    null,
    2,
  ) + "\n",
);

step("done");
console.log(`\n  Desktop bundle: ${dist}\n  Run: ${join(bin, `nyawit-orchestrator${target.exe}`)}\n`);
