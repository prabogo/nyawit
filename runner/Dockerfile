# ---- Runner ----------------------------------------------------------------
#
# A small HTTP service that receives a generated workspace and runs one
# Playwright spec inside this image. It exists so the API container stays
# `oven/bun:1.4-slim` — no browser, no Playwright package, no Docker socket —
# while a run still gets real browsers and a real browser automation install.
#
#   POST /run                { runId, files, spec, env, browser, baseUrl, timeoutMs }
#        -> 202               { runId, status: "queued" }
#   GET  /run/:runId          { runId, status, queuedAt, startedAt, finishedAt, result? }
#   POST /run/:runId/cancel   stop a queued or in-flight run
#   GET  /health
#
# The base is the official Playwright image because it already contains Chromium,
# Firefox and WebKit. Bun is copied in as one static binary so this service stays
# in the same language as the API.
#
# Pin the tag: the bundled browser build is what a stored spec is executed
# against, so upgrading it should be a deliberate change. Keep this version in
# sync with the `@playwright/test` pin in package.json and DEFAULT_RUNNER_VERSION.
# ---------------------------------------------------------------------------

# ---- Bun, copied as one static binary into the runtime image --------------
FROM oven/bun:1.4-slim@sha256:b780593f3e10918cbdaec3d5a08d52224b9198069a65eb47812085c2ec007643 AS bun

# ---- Runtime: Playwright browsers + Bun -----------------------------------
FROM mcr.microsoft.com/playwright:v1.66.1-noble@sha256:6e51ecafc37cbc4a35e851b5610767561f89e7f0de7d2e91032b74a24f854199

COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun

# Live browser view: Xvfb renders the headed window, x11vnc exposes the display,
# and websockify serves noVNC's static client on LIVE_PORT.
RUN apt-get update \
  && apt-get install -y --no-install-recommends xvfb x11vnc novnc websockify \
  && rm -rf /var/lib/apt/lists/*

# noVNC's UI fetches ./package.json for its version badge, but the Debian
# package ships without it, so every viewer logs a 404. Publish the installed
# version so the live/record panes stay quiet.
RUN printf '{"name":"novnc","version":"%s"}\n' \
      "$(dpkg-query -W -f='${Version}' novnc | cut -d: -f2 | cut -d- -f1)" \
      > /usr/share/novnc/package.json

ENV RUNNER_PORT=8090
ENV RUNNER_WORK_DIR=/tmp/runs
# The browsers are already in the image; installing the test package must not
# download them a second time.
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
ENV NO_COLOR=1
ENV CI=1

WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production
COPY server.ts recorder.ts browser-setup.ts ./

RUN mkdir -p /tmp/runs

EXPOSE 8090 6080 6081

# Compose supplies its own healthcheck; this one covers a plain `docker run`.
HEALTHCHECK --interval=20s --timeout=3s --start-period=15s --retries=3 \
  CMD bun -e "const r = await fetch('http://127.0.0.1:' + (process.env.RUNNER_PORT ?? 8090) + '/health'); process.exit(r.ok ? 0 : 1)"

# Runs as root, which is what the Playwright image is built for. The service
# writes only under RUNNER_WORK_DIR, inside the container.
CMD ["bun", "server.ts"]