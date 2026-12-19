import { describe, expect, it } from "bun:test";
import path from "node:path";

import * as build from "../scripts/build.mjs";

function fakeSpawn(result = { status: 0 }, calls = []) {
  const spawn = (...args) => {
    calls.push(args);
    return result;
  };
  return { spawn, calls };
}

describe("electron build script", () => {
  it("checks whether commands exist on each platform", () => {
    const calls = [];
    const spawn = (command, args, options) => {
      calls.push({ command, args, options });
      return { status: 0 };
    };
    expect(build.commandExists("bun", { spawn })).toBe(true);
    expect(calls[0]?.command).toBe("which");
    expect(calls[0]?.args).toEqual(["bun"]);
    expect(calls[0]?.options).toEqual({ stdio: "ignore" });

    const winCalls = [];
    const winSpawn = (command) => {
      winCalls.push(command);
      return { status: 1 };
    };
    expect(
      build.commandExists("wine", { platform: "win32", spawn: winSpawn }),
    ).toBe(false);
    expect(winCalls).toEqual(["where"]);
  });

  it("parses option values with fallbacks", () => {
    expect(build.value("os", "linux", ["--os=win"])).toBe("win");
    expect(build.value("arch", "x64", ["--dir"])).toBe("x64");
    expect(build.value("os", "linux")).toBe("linux");
  });

  it("resolves host targets and architectures", () => {
    expect(build.hostOs("win32")).toBe("win");
    expect(build.hostOs("darwin")).toBe("mac");
    expect(build.hostOs("linux")).toBe("linux");
    expect(build.hostOs()).toBe(
      process.platform === "win32"
        ? "win"
        : process.platform === "darwin"
          ? "mac"
          : "linux",
    );
    expect(build.hostArch("arm64")).toBe("arm64");
    expect(build.hostArch("x64")).toBe("x64");
    expect(build.hostArch()).toBe(process.arch === "arm64" ? "arm64" : "x64");
  });

  it("parses valid build targets", () => {
    expect(
      build.parseOptions({
        args: ["--dir", "--os=mac", "--arch=arm64"],
        platform: "darwin",
        arch: "x64",
      }),
    ).toEqual({
      dirOnly: true,
      os: "mac",
      arch: "arm64",
      desktopTarget: "mac",
    });
    expect(
      build.parseOptions({
        args: ["--os=mac", "--arch=x64"],
        platform: "darwin",
        arch: "arm64",
      }).desktopTarget,
    ).toBe("mac-x64");
    expect(
      build.parseOptions({
        args: ["--os=linux", "--arch=arm64"],
        platform: "linux",
        arch: "x64",
      }).desktopTarget,
    ).toBe("linux-arm64");
    expect(
      build.parseOptions({
        args: ["--os=linux", "--arch=x64"],
        platform: "linux",
        arch: "arm64",
      }).desktopTarget,
    ).toBe("linux");
    expect(
      build.parseOptions({
        args: ["--os=win", "--arch=x64"],
        platform: "win32",
        arch: "x64",
      }).desktopTarget,
    ).toBe("win");
    expect(
      build.parseOptions({
        args: ["--os=linux"],
        platform: "darwin",
        arch: "arm64",
      }),
    ).toEqual({
      dirOnly: false,
      os: "linux",
      arch: "arm64",
      desktopTarget: "linux-arm64",
    });
  });

  it("requires wine for Windows builds on Linux only when missing", () => {
    const { spawn, calls } = fakeSpawn({ status: 0 });
    expect(
      build.parseOptions({
        args: ["--os=win", "--arch=x64"],
        platform: "linux",
        arch: "x64",
        spawn,
      }).desktopTarget,
    ).toBe("win");
    expect(calls[0]?.[0]).toBe("which");
    expect(calls[0]?.[1]).toEqual(["wine"]);

    expect(() =>
      build.parseOptions({
        args: ["--os=win", "--arch=x64"],
        platform: "linux",
        arch: "x64",
        spawn: () => ({ status: 1 }),
      }),
    ).toThrow(/needs wine/);
  });

  it("rejects invalid target options", () => {
    expect(() =>
      build.parseOptions({ args: ["--os=freebsd"], platform: "linux" }),
    ).toThrow(/Unknown --os/);
    expect(() =>
      build.parseOptions({ args: ["--arch=ia32"], platform: "linux" }),
    ).toThrow(/Unknown --arch/);
    expect(() =>
      build.parseOptions({
        args: ["--os=win", "--arch=arm64"],
        platform: "win32",
      }),
    ).toThrow(/Windows installers are x64 only/);
    expect(() =>
      build.parseOptions({ args: ["--os=mac"], platform: "linux" }),
    ).toThrow(/must be built on macOS/);
  });

  it("runs commands with inherited stdio and logs the command", () => {
    const logs = [];
    const calls = [];
    const env = { CUSTOM: "1" };
    build.run("bun", ["desktop/build.ts"], "/repo", {
      env,
      log: (line) => logs.push(line),
      spawn: (command, args, options) => {
        calls.push({ command, args, options });
        return { status: 0 };
      },
    });
    expect(logs).toEqual(["\n▸ bun desktop/build.ts"]);
    expect(calls).toEqual([
      {
        command: "bun",
        args: ["desktop/build.ts"],
        options: {
          cwd: "/repo",
          stdio: "inherit",
          env,
          shell: false,
        },
      },
    ]);
  });

  it("quotes commands with spaces when invoking a Windows shell", () => {
    const calls = [];
    build.run("C:\\Program Files\\tool", ["arg"], "/repo", {
      platform: "win32",
      env: {},
      log: () => {},
      spawn: (command, args, options) => {
        calls.push({ command, args, options });
        return { status: 0 };
      },
    });
    expect(calls[0]?.command).toBe('"C:\\Program Files\\tool"');
    expect(calls[0]?.options.shell).toBe(true);
  });

  it("throws spawn errors and non-zero exit statuses", () => {
    const spawnError = new Error("spawn failed");
    expect(() =>
      build.run("bun", ["build"], "/repo", {
        log: () => {},
        spawn: () => ({ error: spawnError, status: 0 }),
      }),
    ).toThrow(spawnError);
    expect(() =>
      build.run("bun", ["build"], "/repo", {
        log: () => {},
        spawn: () => ({ status: 2 }),
      }),
    ).toThrow(/exited with code 2/);
  });

  it("builds desktop and electron artifacts for linux", () => {
    const { spawn, calls } = fakeSpawn({ status: 0 });
    build.main({
      args: ["--dir", "--os=linux", "--arch=arm64"],
      platform: "linux",
      arch: "x64",
      env: { BUN: "/custom/bun" },
      spawn,
      log: () => {},
    });
    expect(calls).toHaveLength(2);
    expect(calls[0]?.[0]).toBe("/custom/bun");
    expect(calls[0]?.[1]).toEqual([
      "desktop/build.ts",
      "--target=linux-arm64",
    ]);
    expect(calls[1]?.[0]).toBe(
      path.join(
        path.resolve(import.meta.dir, ".."),
        "node_modules",
        ".bin",
        "electron-builder",
      ),
    );
    expect(calls[1]?.[1]).toEqual(["--linux", "--arm64", "--dir"]);
    expect(calls[1]?.[2].cwd).toBe(path.resolve(import.meta.dir, ".."));
  });

  it("builds Windows artifacts with the default bun command", () => {
    const { spawn, calls } = fakeSpawn({ status: 0 });
    build.main({
      args: ["--os=win", "--arch=x64"],
      platform: "win32",
      arch: "x64",
      env: {},
      spawn,
      log: () => {},
    });
    expect(calls).toHaveLength(2);
    expect(calls[0]?.[0]).toBe("bun");
    expect(calls[1]?.[0]).toBe(
      path.join(
        path.resolve(import.meta.dir, ".."),
        "node_modules",
        ".bin",
        "electron-builder.cmd",
      ),
    );
    expect(calls[1]?.[1]).toEqual(["--win", "--x64"]);
  });
});
