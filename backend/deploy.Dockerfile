FROM oven/bun:1.4-slim@sha256:b780593f3e10918cbdaec3d5a08d52224b9198069a65eb47812085c2ec007643 AS backend-build
WORKDIR /app
COPY package.json bun.lock* tsconfig.json ./
COPY migrations ./migrations
RUN bun install --frozen-lockfile --production
COPY src ./src

FROM oven/bun:1.4-slim@sha256:b780593f3e10918cbdaec3d5a08d52224b9198069a65eb47812085c2ec007643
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
