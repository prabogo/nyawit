import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  createBrowserSetup,
  loadPlaywright,
  loadPlaywrightFrom,
  type PlaywrightModule,
} from "../browser-setup";

const originalEnv = {
  RUNNER_CLI: process.env.RUNNER_CLI,
  RUNNER_BUN: process.env.RUNNER_BUN,
  RUNNER_BIN: process.env.RUNNER_BIN,
  PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH,
};

let tempDir = "";

function fakePlaywright(
  executablePath: (browser: string) => string | undefined,
): PlaywrightModule {
  const entry = (browser: string) => ({
    executablePath: () => executablePath(browser),
    launch: async () => ({}),
  });
  return {
    chromium: entry("chromium"),
    firefox: entry("firefox"),
    webkit: entry("webkit"),
  };
}

function fakeChild(exited: number | Promise<number>): ReturnType<typeof Bun.spawn> {
  return {
    exited: typeof exited === "number" ? Promise.resolve(exited) : exited,
    pid: 0,
    kill: () => undefined,
  } as unknown as ReturnType<typeof Bun.spawn>;
}

function spawnSpy(
  implementation: (command: string[], options?: unknown) => ReturnType<typeof Bun.spawn>,
) {
  return spyOn(Bun, "spawn").mockImplementation(
    implementation as unknown as typeof Bun.spawn,
  );
}

function setEnv(name: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
}

function throwValue(value: unknown): never {
  throw value as Error;
}

async function caught(promise: Promise<unknown>): Promise<unknown> {
  let rejected = false;
  let reason: unknown;
  try {
    await promise;
  } catch (error) {
    rejected = true;
    reason = error;
  }
  expect(rejected).toBe(true);
  return reason;
}

beforeAll(async () => {
  tempDir = await mkdtemp(join(tmpdir(), "runner-browser-test-"));
});

afterAll(async () => {
  await rm(tempDir, { recursive: true, force: true });
  setEnv("RUNNER_CLI", originalEnv.RUNNER_CLI);
  setEnv("RUNNER_BUN", originalEnv.RUNNER_BUN);
  setEnv("RUNNER_BIN", originalEnv.RUNNER_BIN);
  setEnv("PLAYWRIGHT_BROWSERS_PATH", originalEnv.PLAYWRIGHT_BROWSERS_PATH);
});

beforeEach(() => {
  delete process.env.RUNNER_CLI;
  delete process.env.RUNNER_BUN;
  delete process.env.RUNNER_BIN;
  delete process.env.PLAYWRIGHT_BROWSERS_PATH;
});

afterEach(() => {
  mock.restore();
});

describe("loadPlaywright", () => {
  test("loads the installed playwright module and caches it", async () => {
    const first = loadPlaywright();
    const second = loadPlaywright();
    expect(first).toBe(second);
    const module = await first;
    expect(typeof module.chromium?.launch).toBe("function");
  });

  test("falls through candidate module names", async () => {
    const attempted: string[] = [];
    const module = await loadPlaywrightFrom(async (name) => {
      attempted.push(name);
      if (name !== "playwright-core") {
        throw new Error("missing");
      }
      return { chromium: { launch: async () => ({}) } };
    });
    expect(attempted).toEqual(["@playwright/test", "playwright-core"]);
    expect(typeof module.chromium?.launch).toBe("function");
  });

  test("fails when no playwright candidate loads", async () => {
    const attempted: string[] = [];
    const error = await caught(
      loadPlaywrightFrom(async (name) => {
        attempted.push(name);
        throw new Error("missing");
      }),
    );
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain(
      "No Playwright launcher available in the runner image",
    );
    expect(attempted).toEqual(["@playwright/test", "playwright-core", "playwright"]);
  });
});

describe("createBrowserSetup", () => {
  test("rejects unsupported browser names", async () => {
    const setup = createBrowserSetup(async () => fakePlaywright(() => undefined));
    const error = await caught(setup.ensure("edge"));
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(
      'Unsupported browser "edge"; use chromium, firefox or webkit.',
    );
  });

  test("reports installed browser status and skips installation", async () => {
    const executable = join(tempDir, "installed-chromium");
    await writeFile(executable, "binary");
    const setup = createBrowserSetup(async () => fakePlaywright(() => executable));

    await setup.ensure("  ");
    const status = await setup.status("");
    expect(status).toEqual({
      browser: "chromium",
      installed: true,
      installing: false,
      executablePath: executable,
      error: null,
    });
  });

  test("reports missing and invalid executable paths", async () => {
    const missing = createBrowserSetup(async () => fakePlaywright(() => undefined));
    expect(await missing.status("firefox")).toEqual({
      browser: "firefox",
      installed: false,
      installing: false,
      executablePath: null,
      error: null,
    });

    const broken = createBrowserSetup(async () => {
      throw new Error("cannot load");
    });
    expect(await broken.status("webkit")).toEqual({
      browser: "webkit",
      installed: false,
      installing: false,
      executablePath: null,
      error: null,
    });
  });

  test("installs using RUNNER_CLI when available", async () => {
    const executable = join(tempDir, "cli-chromium");
    const calls: string[][] = [];
    const envs: Array<Record<string, string | undefined>> = [];
    setEnv("RUNNER_CLI", "/opt/pw/cli.js");
    setEnv("RUNNER_BUN", "/opt/bun");
    spyOn(console, "log").mockImplementation(() => undefined);
    spawnSpy((command, options) => {
      calls.push(command);
      envs.push((options as { env?: Record<string, string | undefined> }).env ?? {});
      return fakeChild(
        Promise.resolve(0).then(async () => {
          await writeFile(executable, "binary");
          return 0;
        }),
      );
    });
    const setup = createBrowserSetup(async () => fakePlaywright(() => executable));

    await setup.ensure("chromium");

    expect(calls).toEqual([["/opt/bun", "/opt/pw/cli.js", "install", "chromium"]]);
    expect(envs[0]?.PW_DISABLE_TS_ESM).toBe("1");
  });

  test("installs using default bun when RUNNER_CLI has no RUNNER_BUN", async () => {
    const executable = join(tempDir, "cli-default-bun");
    const calls: string[][] = [];
    setEnv("RUNNER_CLI", "/opt/pw/cli.js");
    spyOn(console, "log").mockImplementation(() => undefined);
    spawnSpy((command) => {
      calls.push(command);
      return fakeChild(
        Promise.resolve().then(async () => {
          await writeFile(executable, "binary");
          return 0;
        }),
      );
    });
    const setup = createBrowserSetup(async () => fakePlaywright(() => executable));

    await setup.ensure("chromium");

    expect(calls[0]?.slice(0, 2)).toEqual(["bun", "/opt/pw/cli.js"]);
  });

  test("installs using RUNNER_BIN", async () => {
    const executable = join(tempDir, "bin-firefox");
    const calls: string[][] = [];
    setEnv("RUNNER_BIN", "/opt/playwright");
    spyOn(console, "log").mockImplementation(() => undefined);
    spawnSpy((command) => {
      calls.push(command);
      return fakeChild(
        Promise.resolve().then(async () => {
          await writeFile(executable, "binary");
          return 0;
        }),
      );
    });
    const setup = createBrowserSetup(async () => fakePlaywright(() => executable));

    await setup.ensure("firefox");

    expect(calls).toEqual([["/opt/playwright", "install", "firefox"]]);
  });

  test("fails installation when no CLI is configured", async () => {
    const executable = join(tempDir, "no-cli-webkit");
    const setup = createBrowserSetup(async () => fakePlaywright(() => executable));

    const error = await caught(setup.ensure("webkit"));
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(
      "The webkit browser is not installed and no Playwright CLI is configured to download it. Set RUNNER_CLI or RUNNER_BIN.",
    );
    const status = await setup.status("webkit");
    expect(status.error).toContain("no Playwright CLI");
    expect(status.installing).toBe(false);
  });

  test("records a failed install exit code", async () => {
    const executable = join(tempDir, "failed-cli");
    setEnv("RUNNER_BIN", "/opt/playwright");
    spyOn(console, "log").mockImplementation(() => undefined);
    spawnSpy(() => fakeChild(7));
    const setup = createBrowserSetup(async () => fakePlaywright(() => executable));

    const error = await caught(setup.ensure("webkit"));
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe("playwright install webkit exited with code 7");
    expect((await setup.status("webkit")).error).toBe(
      "playwright install webkit exited with code 7",
    );
  });

  test("fails when install succeeds but the browser is still missing", async () => {
    const executable = join(tempDir, "still-missing");
    setEnv("RUNNER_BIN", "/opt/playwright");
    setEnv("PLAYWRIGHT_BROWSERS_PATH", "/custom/browsers");
    spyOn(console, "log").mockImplementation(() => undefined);
    spawnSpy(() => fakeChild(0));
    const setup = createBrowserSetup(async () => fakePlaywright(() => executable));

    const error = await caught(setup.ensure("chromium"));
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(
      "Playwright reported success but chromium is still missing in /custom/browsers",
    );
  });

  test("fails with the default path wording when install stays missing", async () => {
    const executable = join(tempDir, "still-missing-default");
    setEnv("RUNNER_BIN", "/opt/playwright");
    spyOn(console, "log").mockImplementation(() => undefined);
    spawnSpy(() => fakeChild(0));
    const setup = createBrowserSetup(async () => fakePlaywright(() => executable));

    const error = await caught(setup.ensure("chromium"));
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(
      "Playwright reported success but chromium is still missing",
    );
  });

  test("deduplicates concurrent installations and reports installing status", async () => {
    const executable = join(tempDir, "pending-chromium");
    setEnv("RUNNER_BIN", "/opt/playwright");
    spyOn(console, "log").mockImplementation(() => undefined);
    let resolveExit: (code: number) => void = () => undefined;
    const exited = new Promise<number>((resolve) => {
      resolveExit = resolve;
    });
    let spawnCount = 0;
    spawnSpy(() => {
      spawnCount += 1;
      return fakeChild(exited);
    });
    const setup = createBrowserSetup(async () => fakePlaywright(() => executable));

    const first = setup.ensure("chromium");
    const second = setup.ensure("chromium");
    expect(second).toBe(first);
    const during = await setup.status("chromium");
    expect(during.installing).toBe(true);
    await writeFile(executable, "binary");
    resolveExit(0);
    await Promise.all([first, second]);
    expect(spawnCount).toBe(1);
    const after = await setup.status("chromium");
    expect(after.installing).toBe(false);
    expect(after.installed).toBe(true);
    expect(after.error).toBeNull();
  });

  test("reports non-Error spawn failures", async () => {
    const executable = join(tempDir, "spawn-throw");
    setEnv("RUNNER_BIN", "/opt/playwright");
    spyOn(console, "log").mockImplementation(() => undefined);
    spawnSpy(() => throwValue("spawn exploded"));
    const setup = createBrowserSetup(async () => fakePlaywright(() => executable));

    expect(await caught(setup.ensure("chromium"))).toBe("spawn exploded");
    expect((await setup.status("chromium")).error).toBe("spawn exploded");
  });
});
