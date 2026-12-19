import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

const repoRoot = join(import.meta.dir, "..");
const runnerDir = join(repoRoot, "runner");
const dataDir = process.env.NYAWIT_DATA_DIR ?? join(homedir(), ".nyawit");
const browsersPath = join(dataDir, "playwright");
const browsers = process.argv.slice(2).filter((arg) => !arg.startsWith("-"));
const selected = browsers.length > 0 ? browsers : ["chromium"];

async function run(cmd: string[], cwd: string): Promise<void> {
  const child = Bun.spawn(cmd, {
    cwd,
    env: {
      ...process.env,
      PLAYWRIGHT_BROWSERS_PATH: browsersPath,
    },
    stdout: "inherit",
    stderr: "inherit",
  });
  const code = await child.exited;
  if (code !== 0) {
    throw new Error(`${cmd.join(" ")} exited with code ${code}`);
  }
}

await mkdir(browsersPath, { recursive: true });

if (!existsSync(join(runnerDir, "node_modules", "@playwright", "test"))) {
  console.log("Installing runner dependencies…");
  await run(["bun", "install"], runnerDir);
}

console.log(
  `Installing Playwright browsers (${selected.join(", ")}) into ${browsersPath}…`,
);
await run(["bun", "x", "playwright", "install", ...selected], runnerDir);

console.log(
  `\nDone. Browsers live in ${browsersPath}.\nSet NYAWIT_DATA_DIR to move them.\n`,
);
