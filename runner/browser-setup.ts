const BROWSERS = ["chromium", "firefox", "webkit"] as const;
export type BrowserName = (typeof BROWSERS)[number];

export type BrowserStatus = {
  browser: string;
  installed: boolean;
  installing: boolean;
  executablePath: string | null;
  error: string | null;
};

type State = {
  pending: Promise<void> | null;
  error: string | null;
};

type PlaywrightBrowserType = {
  executablePath?: () => string | undefined;
  launch: (options?: unknown) => Promise<unknown>;
  [key: string]: unknown;
};
export type PlaywrightModule = Record<string, PlaywrightBrowserType>;

let playwrightPromise: Promise<PlaywrightModule> | null = null;

export async function loadPlaywrightFrom(
  load: (name: string) => Promise<unknown> = (name) => import(name),
): Promise<PlaywrightModule> {
  const candidates = ["@playwright/test", "playwright-core", "playwright"];
  for (const name of candidates) {
    try {
      return (await load(name)) as PlaywrightModule;
    } catch {
    }
  }
  throw new Error("No Playwright launcher available in the runner image");
}

export function loadPlaywright(): Promise<PlaywrightModule> {
  playwrightPromise ??= loadPlaywrightFrom();
  return playwrightPromise;
}

function isBrowserName(value: string): value is BrowserName {
  return (BROWSERS as readonly string[]).includes(value);
}

function log(message: string, extra: Record<string, unknown> = {}): void {
  console.log(
    JSON.stringify({
      level: "info",
      message,
      ...extra,
      timestamp: new Date().toISOString(),
    }),
  );
}

function installCommand(browser: BrowserName): string[] | null {
  const cli = process.env.RUNNER_CLI?.trim();
  if (cli) {
    return [process.env.RUNNER_BUN?.trim() || "bun", cli, "install", browser];
  }
  const bin = process.env.RUNNER_BIN?.trim();
  if (bin) {
    return [bin, "install", browser];
  }
  return null;
}

export type BrowserSetup = {
  ensure(browser: string): Promise<void>;
  status(browser: string): Promise<BrowserStatus>;
};

export function createBrowserSetup(
  load: () => Promise<PlaywrightModule> = loadPlaywright,
): BrowserSetup {
  const states = new Map<string, State>();

  function stateFor(browser: string): State {
    let state = states.get(browser);
    if (!state) {
      state = { pending: null, error: null };
      states.set(browser, state);
    }
    return state;
  }

  async function executablePath(browser: string): Promise<string | null> {
    try {
      const playwright = await load();
      const type = playwright?.[browser];
      const path = type?.executablePath?.();
      return typeof path === "string" && path.length > 0 ? path : null;
    } catch {
      return null;
    }
  }

  async function installed(browser: string): Promise<boolean> {
    const path = await executablePath(browser);
    return path !== null && (await Bun.file(path).exists());
  }

  async function install(browser: BrowserName, state: State): Promise<void> {
    const command = installCommand(browser);
    if (!command) {
      throw new Error(
        `The ${browser} browser is not installed and no Playwright CLI is ` +
          `configured to download it. Set RUNNER_CLI or RUNNER_BIN.`,
      );
    }

    const browsersPath =
      process.env.PLAYWRIGHT_BROWSERS_PATH || "(Playwright default)";
    log("downloading Playwright browser", {
      browser,
      browsersPath,
      command: command.join(" "),
    });

    const child = Bun.spawn(command, {
      env: {
        ...process.env,
        ...(process.env.RUNNER_CLI ? { PW_DISABLE_TS_ESM: "1" } : {}),
      },
      stdout: "inherit",
      stderr: "inherit",
    });
    const code = await child.exited;
    if (code !== 0) {
      throw new Error(`playwright install ${browser} exited with code ${code}`);
    }
    if (!(await installed(browser))) {
      throw new Error(
        `Playwright reported success but ${browser} is still missing` +
          (browsersPath === "(Playwright default)" ? "" : ` in ${browsersPath}`),
      );
    }

    state.error = null;
    log("Playwright browser ready", {
      browser,
      executablePath: await executablePath(browser),
    });
  }

  return {
    ensure(browser) {
      const name = browser?.trim() || "chromium";
      if (!isBrowserName(name)) {
        return Promise.reject(
          new Error(
            `Unsupported browser "${name}"; use chromium, firefox or webkit.`,
          ),
        );
      }

      const state = stateFor(name);
      if (state.pending) {
        return state.pending;
      }
      state.pending = (async () => {
        if (await installed(name)) {
          state.error = null;
          return;
        }
        try {
          await install(name, state);
        } catch (error) {
          state.error = error instanceof Error ? error.message : String(error);
          throw error;
        }
      })().finally(() => {
        state.pending = null;
      });
      return state.pending;
    },

    async status(browser) {
      const name = browser?.trim() || "chromium";
      const state = stateFor(name);
      const path = await executablePath(name);
      return {
        browser: name,
        installed: path !== null && (await Bun.file(path).exists()),
        installing: state.pending !== null,
        executablePath: path,
        error: state.error,
      };
    },
  };
}
