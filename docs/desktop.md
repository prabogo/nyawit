# Desktop build

Nyawit can run as a local application. The same four processes stay, but they run
on the user's machine instead of in Compose:

| Process | Desktop shape |
| --- | --- |
| `pglite-db` | PGlite (PostgreSQL in WASM) exposed on the Postgres wire protocol |
| `backend` | Bun + Hono with `AUTH_MODE=local` — no identity provider |
| `runner` | Bun + Playwright, headed on the real desktop display |
| `frontend` | Next.js, unchanged, pointed at the local API |

The hosted (OIDC) deployment is unchanged: without `AUTH_MODE=local` every code
path behaves exactly as before.

## Run it locally

```bash
make desktop              # opens the stack in an Electron window
make desktop-headless     # boots the stack on loopback and prints the URL
make desktop-db-verify    # proves the Postgres schema migrates on PGlite
make desktop-runner-setup # pre-downloads Playwright browsers (optional)
make desktop-build        # compiles the bundle into desktop/dist
```

`make desktop` launches the Electron shell, installing its dependencies on the
first run, and pops up the native window once the stack is ready.

The runner downloads a missing browser automatically on first use (into
`~/.nyawit/playwright`), so a fresh install can record or run without a separate
setup step. `make desktop-runner-setup` just pre-seeds that download.

`make desktop-headless` uses the dev frontend (compiles on demand). Set
`NYAWIT_FRONTEND_MODE=start` after `next build` to run the production server.
`NYAWIT_LOCAL_TOKEN` pins the local token instead of generating one per launch
(handy for scripted checks).

### Bundle

`make desktop-build` writes a self-contained tree to `desktop/dist/`:

```
bin/bun                 copied from the Bun that built it
bin/nyawit-orchestrator supervisor (single executable)
bin/nyawit-backend      API (single executable)
bin/nyawit-runner       Playwright runner (single executable)
db/                     PGlite server + WASM dependencies
runner/node_modules/    Playwright modules the generated fixture resolves
frontend/               Next.js standalone server
migrations/             SQL applied on first boot
```

Run `desktop/dist/bin/nyawit-orchestrator`; it detects the bundle by finding
`nyawit-backend` beside itself and starts the Next standalone server with the
bundled Bun runtime. The binary is verified end-to-end: a stored spec runs on the
host display and returns `passed` with before/after screenshots plus console and
trace evidence, and interactive
recording streams steps with `viewerUrl: null`.

Ports (override with `NYAWIT_*_PORT`): API `39217`, web `39218`, database `39219`,
runner `39220`, mockups `39221`. Data lives under `~/.nyawit` (`NYAWIT_DATA_DIR`
to change): `pglite/`, `assets/`, `screenshots/`, `mockups/`, `runs/`, plus
`secrets.key` (the local KEK that wraps per-suite/flow env DEKs). Back up
`secrets.key` with `pglite/`; without it, stored secret env values cannot be
decrypted. Set `SECRETS_MASTER_KEY` to use an externally managed key instead.
Contracts are enforced by default (`CONTRACTS_ENFORCE=enforce`); set
`CONTRACTS_ENFORCE=warn` or `off` before launching to change the gate.

## Authentication in local mode

There is **no login and no IdP**, but the API is not open. The orchestrator
generates a random `LOCAL_AUTH_TOKEN` per launch and passes it to both the
frontend and the backend. The backend verifies it in constant time; the frontend
injects it on every server-to-server call. A stray local process that finds the
loopback port still cannot drive the portal or MCP without the token.

`LOCAL_USERNAME` is the display name; runs are attributed to `subject: "local"`.
Local sessions are treated as human sessions for contract approval and sign-off.
API tokens (for MCP clients) still work and are managed from `/dashboard/mcp`, but
they cannot approve or reject contracts.

## Database

PGlite speaks the Postgres wire protocol, so `backend/src/db/client.ts` and every
migration are reused untouched. Keep `DATABASE_POOL_MAX=1`: PGlite serialises
queries, and the desktop app is single-user. The orchestrator also sets
`DATABASE_PREPARE=false`. PGlite's socket server runs every connection on one
shared session, so a named prepared statement survives after its client
disconnects; when the pool reopens a connection and reuses the same name,
Postgres rejects it with `prepared statement "..." already exists`, which the
token lookup surfaces as a spurious 401. Disabling named prepared statements
avoids the collision. `make desktop-db-verify` applies all migrations and
round-trips JSONB against a real PGlite instance.

## Runner

`RUNNER_DISPLAY_MODE=host` makes Playwright draw a real browser window on the
desktop session; there is no Xvfb, x11vnc or noVNC, and runs may be concurrent
when `RUNNER_CONCURRENCY` is raised above its default of `1`. The same value is
passed to both the API admission queue and the runner.
Recording uses that same window, so `viewerUrl`/`liveViewUrl` stay `null` and the
dashboard hides the embedded live section entirely; the portal keeps the stop
control and recorded steps. Pauses between recorded actions are preserved as
per-step delays and replayed by the generated spec. Set `RUNNER_BIN` /
`QA_PLAYWRIGHT_MODULE` if Playwright is installed outside the runner directory.

The container shape is unchanged: without `RUNNER_DISPLAY_MODE=host`, `LIVE_ENABLED`
still starts the shared Xvfb + noVNC stack.

## Electron shell

`electron/` is the desktop shell. It bundles Chromium and Node, so it needs no
Rust toolchain or system WebView libraries.

```bash
make electron-install      # once
make electron-dev          # runs the shell against desktop/dist
make electron-pack         # builds desktop/dist, then an unpacked app in electron/release
make electron-dist         # builds this platform's installer in electron/release
make electron-dist-linux   # AppImage
make electron-dist-win     # NSIS installer (x64)
make electron-dist-mac     # dmg (arm64 by default)
```

Each target rebuilds `desktop/dist` for the target OS first (`--target=win`,
`--target=mac`, `--target=linux`), so the installer carries executables and a Bun
runtime for the platform it installs on. The installer itself still needs a
suitable host: dmg requires macOS, and NSIS requires Windows or wine on Linux.
The installed app name is **Nyawit** and the artifacts are written as
`Nyawit-<version>-<os>-<arch>.<ext>`.

`main.js` starts the bundled `desktop/dist/bin/nyawit-orchestrator`, waits for the
portal on `http://127.0.0.1:39218`, then loads it in a window with
`contextIsolation`, no `nodeIntegration`, and the renderer sandbox on. It holds a
single-instance lock and terminates the whole process group on quit. In
development it prefers the compiled bundle and falls back to
`bun desktop/orchestrator.ts`.

`electron-builder` packages `desktop/dist` as an extra resource, so the installer
carries the API, runner, PGlite, migrations, the Next server and the Bun runtime.
Targets: AppImage (Linux), dmg (macOS), NSIS (Windows). The Linux `--dir`
build is verified here: the packaged binary starts the orchestrator from
`resources/desktop/dist/bin/` and reports the stack ready. Use
`make electron-dist-<platform>` (or `npm run dist:<platform>` inside `electron/`)
to build each installer.

### Window chrome

Windows and Linux use a frameless window with an in-app title bar
(`frontend/src/components/desktop-titlebar.tsx`): a translucent, draggable bar
with the brand and custom minimize/maximize/close controls. macOS keeps its
native traffic lights (`titleBarStyle: hiddenInset`), and the bar leaves space
for them.

The renderer only gets the small `window.nyawit` bridge from
`electron/preload.js` (`minimize`, `toggleMaximize`, `close`, `isMaximized`,
`onMaximizedChange`). The main process handles those over IPC and broadcasts
maximize state, so the restore glyph stays correct. In the browser the bridge is
absent and the title bar renders nothing; `html.desktop-shell` offsets the page
by the bar height so existing `h-screen` layouts still fit.

Inside the desktop shell the app-shell pages are exactly the usable window height
and the body does not scroll: the content pane is the only scroller, so there is
no outer scrollbar beside the in-page one. The portal footer (the copyright line)
is hidden there because the desktop app has no page footer; the copyright is
carried by the installer's app metadata. Browser deployments keep both.

### Smoke test

```bash
cd electron && NYAWIT_ELECTRON_SMOKE=1 npm start -- --no-sandbox
```

It starts the stack, waits for the portal, then exits. On a headless CI host where
Chromium cannot initialise its GPU/network service, that is the level of coverage
available; set `NYAWIT_ELECTRON_SMOKE_WINDOW=1` on a real desktop to also load the
renderer.

## Troubleshooting

If the app opens a dialog saying the local stack exited, the dialog includes the
last error lines from the orchestrator and the full log is written to
`desktop.log` in the app's userData folder (`%APPDATA%\Nyawit\desktop.log` on
Windows). The most common cause is a previous run leaving a child alive so one of
the fixed ports is still bound; quit any leftover `nyawit`/`bun` processes and
check ports `39217`–`39220`. The same log is printed when the packaged
orchestrator is run from a terminal.

## Limitations

- Fixed loopback ports for now: `NEXT_PUBLIC_BACKEND_URL` is baked into the
  client bundle, so dynamic ports need a client-URL refactor. `MCP_PUBLIC_URL`
  already carries the real runtime endpoint.
- Playwright browsers are not bundled in the installer. The runner downloads the
  pinned build on first use; on a slow connection that first run waits for the
  download. Set `RUNNER_AUTO_INSTALL_BROWSER=false` to disable it and use
  `make desktop-runner-setup` instead.
- macOS/Windows signing and notarization are release work, not runtime work.