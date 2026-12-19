import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

type Child = {
  name: string;
  process: ReturnType<typeof Bun.spawn>;
};

const repoRoot = join(import.meta.dir, "..");
const dataDir =
  process.env.NYAWIT_DATA_DIR ?? join(homedir(), ".nyawit");
const frontendMode = process.env.NYAWIT_FRONTEND_MODE ?? "dev";

const exe = process.platform === "win32" ? ".exe" : "";
const bundled =
  process.env.NYAWIT_BUNDLED === "1" ||
  existsSync(join(dirname(process.execPath), `nyawit-backend${exe}`));
const binDir = bundled ? dirname(process.execPath) : "";
const distRoot = bundled ? dirname(binDir) : "";
const bunRuntime = bundled ? join(binDir, `bun${exe}`) : "bun";

function firstExisting(...paths: string[]): string | undefined {
  return paths.find((path) => path.length > 0 && existsSync(path));
}

const ports = {
  db: numberEnv("NYAWIT_DB_PORT", 39219),
  api: numberEnv("NYAWIT_API_PORT", 39217),
  runner: numberEnv("NYAWIT_RUNNER_PORT", 39220),
  web: numberEnv("NYAWIT_WEB_PORT", 39218),
  mockup: numberEnv("NYAWIT_MOCKUP_PORT", 39221),
};

const localToken =
  process.env.NYAWIT_LOCAL_TOKEN ?? crypto.randomUUID() + crypto.randomUUID();
const runnerToken = crypto.randomUUID();

function localSecretsKey(): string {
  const configured = process.env.SECRETS_MASTER_KEY?.trim();
  if (configured) {
    return configured;
  }
  const keyPath = join(dataDir, "secrets.key");
  if (existsSync(keyPath)) {
    return readFileSync(keyPath, "utf8").trim();
  }
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const generated = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64");
  writeFileSync(keyPath, `${generated}\n`, { mode: 0o600 });
  return generated;
}

const secretsKey = localSecretsKey();
const children: Child[] = [];
let shuttingDown = false;

function numberEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) {
    return fallback;
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0 || value > 65535) {
    throw new Error(`${name} must be a TCP port, got "${raw}"`);
  }
  return value;
}

function log(message: string, extra: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({ level: "info", message, ...extra }));
}

function assertPortFree(port: number, label: string): void {
  let server: ReturnType<typeof Bun.serve> | null = null;
  try {
    server = Bun.serve({
      hostname: "127.0.0.1",
      port,
      fetch: () => new Response("probe"),
    });
  } catch {
    throw new Error(
      `${label} port ${port} is already in use. Set NYAWIT_${label.toUpperCase()}_PORT to another port.`,
    );
  } finally {
    void server?.stop(true);
  }
}

function spawn(
  name: string,
  cmd: string[],
  cwd: string,
  env: Record<string, string | undefined>,
): void {
  log("starting", { name, cmd: cmd.join(" "), cwd });
  const child = Bun.spawn({
    cmd,
    cwd,
    env: {
      ...process.env,
      ...env,
    },
    stdout: "inherit",
    stderr: "inherit",
  });

  children.push({ name, process: child });
  void child.exited.then((code) => {
    if (!shuttingDown && code !== 0) {
      console.error(
        JSON.stringify({ level: "error", message: `${name} exited`, code }),
      );
      void shutdown(1);
    }
  });
}

async function waitForPort(port: number, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const socket = await Bun.connect({
        hostname: "127.0.0.1",
        port,
        socket: { data() {}, open() {}, close() {}, error() {} },
      });
      socket.end();
      return;
    } catch {
      await Bun.sleep(150);
    }
  }
  throw new Error(`Timed out waiting for 127.0.0.1:${port}`);
}

async function waitForHttp(url: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { redirect: "manual" });
      if (response.status < 500) {
        return;
      }
    } catch {
    }
    await Bun.sleep(300);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function shutdown(exitCode = 0): Promise<void> {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  log("stopping stack");

  for (const child of [...children].reverse()) {
    try {
      child.process.kill("SIGTERM");
    } catch {
    }
  }

  await Promise.all(
    children.map((child) =>
      Promise.race([
        child.process.exited,
        Bun.sleep(5000).then(() => {
          try {
            child.process.kill("SIGKILL");
          } catch {
          }
        }),
      ]),
    ),
  );

  process.exit(exitCode);
}

async function main(): Promise<void> {
  const assetsDir = join(dataDir, "assets");
  const screenshotsDir = join(dataDir, "screenshots");
  const mockupsDir = join(dataDir, "mockups");
  const pgliteDir = join(dataDir, "pglite");
  const runsDir = join(dataDir, "runs");
  const browsersPath = join(dataDir, "playwright");
  await Promise.all([
    mkdir(assetsDir, { recursive: true }),
    mkdir(screenshotsDir, { recursive: true }),
    mkdir(mockupsDir, { recursive: true }),
    mkdir(pgliteDir, { recursive: true }),
    mkdir(runsDir, { recursive: true }),
    mkdir(browsersPath, { recursive: true }),
  ]);

  log("desktop data directory", { path: dataDir });

  assertPortFree(ports.db, "db");
  assertPortFree(ports.api, "api");
  assertPortFree(ports.runner, "runner");
  assertPortFree(ports.web, "web");
  assertPortFree(ports.mockup, "mockup");

  const databaseUrl = `postgres://postgres:postgres@127.0.0.1:${ports.db}/postgres`;
  const webOrigin = `http://127.0.0.1:${ports.web}`;

  const dbCwd = bundled ? join(distRoot, "db") : join(repoRoot, "desktop", "db");
  const backendCwd = bundled ? distRoot : join(repoRoot, "backend");
  const runnerCwd = bundled ? join(distRoot, "runner") : join(repoRoot, "runner");
  const frontendCwd = bundled ? join(distRoot, "frontend") : join(repoRoot, "frontend");

  const playwrightModule = firstExisting(
    process.env.QA_PLAYWRIGHT_MODULE ?? "",
    join(runnerCwd, "node_modules", "@playwright", "test"),
  );
  const playwrightCli = firstExisting(
    process.env.RUNNER_CLI ?? "",
    join(runnerCwd, "node_modules", "@playwright", "test", "cli.js"),
  );
  const playwrightBin = firstExisting(
    process.env.RUNNER_BIN ?? "",
    join(runnerCwd, "node_modules", ".bin", "playwright"),
  );

  spawn("pglite-db", [bunRuntime, "server.ts"], dbCwd, {
    DB_PATH: pgliteDir,
    DB_PORT: String(ports.db),
    DB_HOST: "127.0.0.1",
  });
  await waitForPort(ports.db, 30_000);

  spawn(
    "backend",
    bundled ? [join(binDir, `nyawit-backend${exe}`)] : ["bun", "src/index.ts"],
    backendCwd,
    {
      NODE_ENV: bundled ? "production" : "development",
      HOST: "127.0.0.1",
      PORT: String(ports.api),
      AUTH_MODE: "local",
      LOCAL_AUTH_TOKEN: localToken,
      LOCAL_USERNAME: "Local user",
      DATABASE_URL: databaseUrl,
      SECRETS_KEK_PROVIDER: "local",
      SECRETS_MASTER_KEY: secretsKey,
      SECRETS_MASTER_KEY_ID: process.env.SECRETS_MASTER_KEY_ID ?? "desktop",
      DATABASE_POOL_MAX: "1",
      DATABASE_PREPARE: "false",
      DATABASE_MIGRATE_ON_BOOT: "true",
      CORS_ORIGINS: webOrigin,
      ASSETS_DIR: assetsDir,
      SCREENSHOTS_DIR: screenshotsDir,
      MOCKUPS_DIR: mockupsDir,
      MOCKUP_PORT: String(ports.mockup),
      MOCKUP_PUBLIC_URL: `http://127.0.0.1:${ports.mockup}`,
      PUBLIC_FRONTEND_URL: webOrigin,
      CONTRACTS_ENFORCE: process.env.CONTRACTS_ENFORCE ?? "enforce",
      RUNNER_URL: `http://127.0.0.1:${ports.runner}`,
      RUNNER_TOKEN: runnerToken,
      RUN_TIMEOUT_SECONDS: "300",
      RUNNER_CONCURRENCY: process.env.RUNNER_CONCURRENCY ?? "1",
      LIVE_PUBLIC_URL: "",
      LIVE_RECORD_PUBLIC_URL: "",
      RECORD_ENABLED: "true",
      TEST_CYCLE_ENFORCE: process.env.TEST_CYCLE_ENFORCE ?? "off",
      TEST_CYCLE_REQUIRE_REFACTOR:
        process.env.TEST_CYCLE_REQUIRE_REFACTOR ?? "false",
      ...(bundled ? { MIGRATIONS_DIR: join(distRoot, "migrations") } : {}),
    },
  );
  await waitForHttp(`http://127.0.0.1:${ports.api}/health`, 30_000);

  spawn(
    "runner",
    bundled ? [join(binDir, `nyawit-runner${exe}`)] : ["bun", "server.ts"],
    runnerCwd,
    {
      RUNNER_HOST: "127.0.0.1",
      RUNNER_PORT: String(ports.runner),
      RUNNER_TOKEN: runnerToken,
      RUNNER_LOCAL_MODE: "true",
      RUNNER_DISPLAY_MODE: "host",
      RUNNER_CONCURRENCY: process.env.RUNNER_CONCURRENCY ?? "1",
      RUNNER_WORK_DIR: runsDir,
      LIVE_ENABLED: "false",
      RECORD_ENABLED: "true",
      PLAYWRIGHT_BROWSERS_PATH: browsersPath,
      ...(playwrightCli ? { RUNNER_CLI: playwrightCli } : {}),
      ...(bundled ? { RUNNER_BUN: bunRuntime } : {}),
      ...(playwrightBin ? { RUNNER_BIN: playwrightBin } : {}),
      ...(playwrightModule ? { QA_PLAYWRIGHT_MODULE: playwrightModule } : {}),
    },
  );
  await waitForHttp(`http://127.0.0.1:${ports.runner}/health`, 20_000);

  const frontendArgs = bundled
    ? [bunRuntime, "server.js"]
    : frontendMode === "start"
      ? ["bun", "x", "next", "start", "-H", "127.0.0.1", "-p", String(ports.web)]
      : ["bun", "x", "next", "dev", "-H", "127.0.0.1", "-p", String(ports.web)];

  spawn("frontend", frontendArgs, frontendCwd, {
    ...(bundled
      ? {
          NODE_ENV: "production",
          HOSTNAME: "127.0.0.1",
          PORT: String(ports.web),
        }
      : {}),
    AUTH_MODE: "local",
    LOCAL_AUTH_TOKEN: localToken,
    LOCAL_USERNAME: "Local user",
    BACKEND_INTERNAL_URL: `http://127.0.0.1:${ports.api}`,
    NEXT_PUBLIC_BACKEND_URL: `http://127.0.0.1:${ports.api}`,
    MCP_PUBLIC_URL: `http://127.0.0.1:${ports.api}`,
  });
  await waitForHttp(
    webOrigin,
    bundled || frontendMode === "start" ? 30_000 : 180_000,
  );

  log("nyawit desktop is ready", {
    portal: webOrigin,
    api: `http://127.0.0.1:${ports.api}`,
    runner: `http://127.0.0.1:${ports.runner}`,
    mockup: `http://127.0.0.1:${ports.mockup}`,
  });
  console.log(`\n  NYAWIT desktop: ${webOrigin}\n`);
}

process.on("SIGINT", () => void shutdown(0));
process.on("SIGTERM", () => void shutdown(0));

await main().catch(async (error) => {
  console.error(
    JSON.stringify({
      level: "error",
      message: error instanceof Error ? error.message : String(error),
    }),
  );
  await shutdown(1);
});
