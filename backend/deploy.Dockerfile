FROM oven/bun:1.5-slim@sha256:87bb0c95059d336a4f0eeb75385e4035a6027e7323ac0d91587c2fa83e44123d AS backend-build
WORKDIR /app
COPY package.json bun.lock* tsconfig.json ./
COPY migrations ./migrations
RUN bun install --frozen-lockfile --production
COPY src ./src

FROM oven/bun:1.5-slim@sha256:87bb0c95059d336a4f0eeb75385e4035a6027e7323ac0d91587c2fa83e44123d
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8080
COPY --from=backend-build --chown=bun:bun /app/node_modules ./node_modules
COPY --from=backend-build --chown=bun:bun /app/package.json /app/tsconfig.json ./
COPY --from=backend-build --chown=bun:bun /app/src ./src
COPY --from=backend-build --chown=bun:bun /app/migrations ./migrations
USER bun
EXPOSE 8080
CMD ["bun", "src/index.ts"]
