SHELL := /bin/bash
.DEFAULT_GOAL := help

COMPOSE := docker compose
COMPOSE_AUTHENTIK := docker compose -f docker-compose.authentik.yml
ENV_FILE := .env
AUTHENTIK_ENV_FILE := .env.authentik
# Portal settings from `.env`, bundled-IdP settings from `.env.authentik`.
AUTHENTIK_ENV_ARGS := --env-file $(ENV_FILE) --env-file $(AUTHENTIK_ENV_FILE)

# Load both files so the database URLs below and the health probes can use them.
-include $(ENV_FILE)
-include $(AUTHENTIK_ENV_FILE)
export

.PHONY: help init env env-force credentials apply-blueprint network up up-app up-authentik down down-app down-authentik restart \
        build logs logs-authentik ps health test typecheck lint clean nuke \
        db-migrate runner-logs desktop desktop-headless desktop-db-verify desktop-build \
        desktop-runner-setup electron-install electron-dev electron-pack electron-dist \
        electron-dist-linux electron-dist-win electron-dist-win-docker electron-dist-mac

help: ## Show this help
	@grep -hE '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST) \
		| awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-16s\033[0m %s\n", $$1, $$2}'

init: env ## First-time setup: generate env, build images, start the stack
	$(MAKE) build
	$(MAKE) up
	@echo ""
	@echo "  Authentik : http://localhost:$${COMPOSE_PORT_HTTP:-9000}"
	@echo "  Frontend  : $${PUBLIC_FRONTEND_URL:-http://localhost:3000}"
	@echo "  API       : http://localhost:$${BACKEND_PORT:-8080}/health"
	@echo ""
	@user=$$(grep -m1 '^PORTAL_USER=' $(AUTHENTIK_ENV_FILE) 2>/dev/null | cut -d= -f2-); \
	pass=$$(grep -m1 '^PORTAL_USER_PASSWORD=' $(AUTHENTIK_ENV_FILE) 2>/dev/null | cut -d= -f2-); \
	echo "  Portal login: $${user:-user} / $${pass:-nyawit}"
	@echo "  Seeded by the Authentik blueprint; no user setup needed."

env: ## Generate .env + .env.authentik with fresh secrets (no-op if present)
	@bash scripts/init-env.sh

env-force: ## Regenerate both env files with new secrets (invalidates sessions & client secret)
	@bash scripts/init-env.sh --force

credentials: ## Print the seeded portal login
	@user=$$(grep -m1 '^PORTAL_USER=' $(AUTHENTIK_ENV_FILE) 2>/dev/null | cut -d= -f2-); \
	pass=$$(grep -m1 '^PORTAL_USER_PASSWORD=' $(AUTHENTIK_ENV_FILE) 2>/dev/null | cut -d= -f2-); \
	echo "$${user:-user} / $${pass:-nyawit}"

apply-blueprint: ## Re-apply the Authentik blueprint with the running worker's env
	$(COMPOSE_AUTHENTIK) $(AUTHENTIK_ENV_ARGS) exec -T authentik-worker \
		python3 manage.py apply_blueprint nyawit/nyawit.yaml

up: network up-authentik up-app ## Start Authentik, then the application

network: ## Create the Docker network shared by both compose projects
	@docker network inspect $${COMPOSE_NETWORK:-nyawit} >/dev/null 2>&1 \
	  || { docker network create $${COMPOSE_NETWORK:-nyawit} >/dev/null; \
	       echo "Created network $${COMPOSE_NETWORK:-nyawit}"; }

up-authentik: network ## Start Authentik
	$(COMPOSE_AUTHENTIK) $(AUTHENTIK_ENV_ARGS) up -d

up-app: network ## Build and start frontend + backend
	$(COMPOSE) --env-file $(ENV_FILE) up -d --build

down: down-app down-authentik ## Stop the application and Authentik

down-app: ## Stop frontend + backend (keeps the network)
	$(COMPOSE) --env-file $(ENV_FILE) down

down-authentik: ## Stop Authentik (keeps volumes, so data survives)
	$(COMPOSE_AUTHENTIK) $(AUTHENTIK_ENV_ARGS) down

restart: down up ## Restart everything

build: ## Build the application images
	$(COMPOSE) --env-file $(ENV_FILE) build

logs: ## Tail application logs
	$(COMPOSE) --env-file $(ENV_FILE) logs -f --tail=100

logs-authentik: ## Tail Authentik logs
	$(COMPOSE_AUTHENTIK) $(AUTHENTIK_ENV_ARGS) logs -f --tail=100

ps: ## Show container status for both stacks
	@$(COMPOSE) --env-file $(ENV_FILE) ps
	@echo ""
	@$(COMPOSE_AUTHENTIK) $(AUTHENTIK_ENV_ARGS) ps

health: ## Probe the public health endpoints
	@echo -n "backend  : "; curl -fsS http://localhost:$${BACKEND_PORT:-8080}/health || echo "unreachable"
	@echo -n "frontend : "; curl -fsS -o /dev/null -w "%{http_code}\n" \
		$${PUBLIC_FRONTEND_URL:-http://localhost:3000}/login || echo "unreachable"
	@echo -n "authentik: "; curl -fsS -o /dev/null -w "%{http_code}\n" \
		$${AUTHENTIK_BASE_URL:-http://localhost:9000}/-/health/live/ || echo "unreachable"

# Inside Docker the DB host is `postgres`; from the host it is `localhost`.
DATABASE_URL ?= postgres://$(DB_USER):$(DB_PASSWORD)@localhost:$(DB_PORT)/$(DB_DATABASE)
# DB-backed tests only run when TEST_DATABASE_URL is supplied explicitly (for
# example `make test TEST_DATABASE_URL=...` or in CI). Deriving it from the
# deployment `.env` points at a test database that does not exist locally.
export DATABASE_URL

test: ## Run backend, frontend and package tests (uses the Docker database if running)
	cd backend && bun test
	cd frontend && bun test
	cd runner && bun test
	cd desktop/db && bun test
	cd electron && bun test
typecheck: ## Type-check all TS apps
	cd backend && bunx tsc --noEmit
	cd frontend && bunx tsc --noEmit
	cd runner && bunx tsc --noEmit
	cd desktop && bunx tsc --noEmit

lint: ## Lint frontend, TS packages, electron, and shell scripts
	cd frontend && bun run lint
	bun run lint
	@if command -v shellcheck >/dev/null 2>&1; then \
	  shellcheck scripts/*.sh; \
	else \
	  echo "shellcheck not installed; skipping (apt install shellcheck)"; \
	fi

db-migrate: ## Apply pending database migrations via the running backend
	$(COMPOSE) --env-file $(ENV_FILE) restart backend
	@echo "Migrations run automatically on boot; backend restarted."

runner-logs: ## Tail the runner's log
	@$(COMPOSE) --env-file $(ENV_FILE) logs -f --tail=100 runner

desktop: ## Run the desktop app: local stack in an Electron window
	@test -d electron/node_modules/electron || $(MAKE) electron-install
	cd electron && npm start

desktop-headless: ## Run the local desktop stack only (PGlite + API + runner + frontend)
	bun desktop/orchestrator.ts

desktop-db-verify: ## Check the Postgres schema and migrations run on PGlite
	cd desktop/db && bun run verify

desktop-build: ## Assemble the desktop bundle under desktop/dist
	bun desktop/build.ts

desktop-runner-setup: ## Download Playwright browsers into the desktop data dir
	bun desktop/runner-setup.ts

electron-install: ## Install the Electron shell dependencies
	cd electron && npm install

electron-dev: ## Run the Electron desktop app (uses desktop/dist if present)
	cd electron && npm start

electron-pack: ## Build an unpacked Electron app for this platform in electron/release
	cd electron && npm run pack

electron-dist: ## Build this platform's installer (AppImage/dmg/NSIS) in electron/release
	cd electron && npm run dist

electron-dist-linux: ## Build the Linux installer (AppImage)
	cd electron && npm run dist:linux

electron-dist-win: ## Build the Windows installer (NSIS, x64)
	cd electron && npm run dist:win

electron-dist-win-docker: ## Build the Windows installer via Docker (wine), no host wine needed
	docker run --rm \
		--user "$$(id -u):$$(id -g)" \
		-e HOME="$(HOME)" \
		-v "$(HOME):$(HOME)" \
		-v "$(CURDIR):/project" -w /project \
		-v "$(HOME)/.bun/bin/bun:/usr/local/bin/bun:ro" \
		electronuserland/builder:wine \
		bash -c "cd electron && node scripts/build.mjs --os=win"

electron-dist-mac: ## Build the macOS installer (dmg, arm64; pass --arch via npm for x64)
	cd electron && npm run dist:mac

clean: ## Remove application images and build caches
	$(COMPOSE) --env-file $(ENV_FILE) down --rmi local --volumes --remove-orphans

nuke: ## Stop everything and delete ALL data (Authentik database included)
	@echo "This deletes the Authentik database and all portal data."
	@read -p "Type 'yes' to continue: " confirm && [ "$$confirm" = "yes" ]
	$(COMPOSE) --env-file $(ENV_FILE) down --volumes --remove-orphans
	$(COMPOSE_AUTHENTIK) $(AUTHENTIK_ENV_ARGS) down --volumes --remove-orphans