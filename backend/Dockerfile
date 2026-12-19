FROM oven/bun:1.4-slim@sha256:b780593f3e10918cbdaec3d5a08d52224b9198069a65eb47812085c2ec007643 AS deps
WORKDIR /app

# Manifests first so this layer stays cached while source changes.
COPY package.json bun.lock* ./
RUN bun install --frozen-lockfile --production

FROM oven/bun:1.4-slim@sha256:b780593f3e10918cbdaec3d5a08d52224b9198069a65eb47812085c2ec007643 AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=8080

# Run as the unprivileged user shipped with the Bun image.
COPY --from=deps --chown=bun:bun /app/node_modules ./node_modules
COPY --chown=bun:bun package.json tsconfig.json ./
COPY --chown=bun:bun src ./src
# Applied at boot (DATABASE_MIGRATE_ON_BOOT) from the workdir.
COPY --chown=bun:bun migrations ./migrations

# The asset library, screenshot and evidence volumes are mounted under /data.
# Pre-create them owned by `bun` so a fresh named volume inherits writable
# ownership; compose also runs an init service for volumes created before this
# existed.
RUN mkdir -p /data/assets /data/screenshots /data/evidence /data/mockups && chown -R bun:bun /data

USER bun
EXPOSE 8080

# Compose supplies its own; this covers plain `docker run`.
HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=5 \
  CMD bun -e "const r = await fetch('http://127.0.0.1:' + (process.env.PORT ?? 8080) + '/health'); process.exit(r.ok ? 0 : 1)"

CMD ["bun", "src/index.ts"]