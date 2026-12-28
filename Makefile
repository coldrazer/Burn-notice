# Burn Notice: one-command jobs. Run from the repo root.
#   make setup     install Python (uv) and Node dependencies
#   make ingest    build .data/grid.sqlite from the GRID starter clone
#   make icons     cache champion icons from Riot Data Dragon (optional, online once)
#   make dev       run the web app at http://127.0.0.1:3000
#   make check     lint, typecheck, test and build everything, then guard the data
#   make demo      production build, served at http://127.0.0.1:3000
#   make seed      three realistic scenarios against real opponents
#   make try       the whole app on synthetic data (no GRID data needed)
#   make bench     benchmarks into docs/benchmarks.json

SHELL := /bin/bash
.DEFAULT_GOAL := help

-include .env
BURN_DATA_DIR ?= $(CURDIR)/.data
OUR_TEAM_ID ?= 47351
export STL_DATA_DIR BURN_DATA_DIR OUR_TEAM_ID

PY := cd pipeline && uv run
WEB := cd web &&

.PHONY: help setup ingest icons doctor scout guard dev build demo check check-pipeline check-web coverage \
        check-db hooks seed replay-check audit verify e2e clean backup restore db-down screenshots \
        drift-check migrate-check schema-check build-scan synth try bench docs-screenshots backtest site

help:
	@grep -E '^#   make' Makefile | sed 's/^#   //'
	@echo "  make doctor / scout TEAM=\"Team Liquid Alienware\" / replay-check / audit / verify SERIES=id / e2e"

setup:
	cd pipeline && uv sync
	$(WEB) npm ci
	$(PY) burn guard --install-hook
	$(WEB) npm audit --omit=dev --audit-level=moderate

ingest:
	$(PY) burn ingest

icons:
	$(PY) burn icons

doctor:
	$(PY) burn doctor

scout:
	@test -n "$(TEAM)" || (echo 'usage: make scout TEAM="Team Liquid Alienware"' && exit 2)
	$(PY) burn scout "$(TEAM)"

guard:
	$(PY) burn guard --history

hooks:
	$(PY) burn guard --install-hook

dev:
	$(WEB) npm run dev

build:
	$(WEB) npm run build

demo: build ## Production build, seeded if empty, at http://127.0.0.1:3000 (Ctrl+C stops it cleanly)
	$(WEB) npm run demo-prep
	$(WEB) exec npm run start

# Synthetic data lives apart from the real database, so trying it never touches your scenarios.
DEMO_DIR := $(CURDIR)/.data/demo
DEMO_ENV := STL_DATA_DIR=$(DEMO_DIR)/source BURN_DATA_DIR=$(DEMO_DIR) OUR_TEAM_ID=900001

synth: ## Generate a synthetic season and build its database in .data/demo
	$(PY) burn synth "$(DEMO_DIR)/source"
	cd pipeline && $(DEMO_ENV) uv run burn ingest

try: synth ## The whole app on synthetic data at http://127.0.0.1:3000 (no GRID data needed)
	$(MAKE) demo $(DEMO_ENV)

backup: ## Copy app.sqlite (saved scenarios) to .data/backups/
	$(WEB) npm run backup

restore: ## Restore app.sqlite from FILE=<backup> (stop the app first)
	@test -n "$(FILE)" || (echo 'usage: make restore FILE=.data/backups/app-....sqlite' && exit 2)
	$(WEB) npm run restore -- "$(abspath $(FILE))"

db-down: ## Roll app.sqlite back one migration (make backup first; stop the app first)
	$(WEB) npm run db:down

check: check-pipeline check-web check-db guard

check-pipeline:
	$(PY) ruff check .
	$(PY) ruff format --check .
	$(PY) mypy
	$(PY) pytest

check-web:
	$(WEB) npm run build
	$(WEB) npm run build-scan
	$(WEB) npm run typecheck
	$(WEB) npm run lint
	$(WEB) npm test

check-db: drift-check migrate-check schema-check

drift-check: ## Fail if web/src/server/schema.ts changed without a migration
	$(WEB) npm run drift-check

migrate-check: ## Migrations up -> down -> up on seeded data keep every row
	$(WEB) npm run migrate-check

schema-check: ## SCHEMA.md matches both live database schemas
	$(WEB) npm run schema-check

build-scan: ## No GRID data in the production build output (run after make build)
	$(WEB) npm run build-scan

seed:
	$(WEB) npm run seed

replay-check:
	$(WEB) npm run replay-check

audit:
	$(WEB) npm run audit

verify:
	@test -n "$(SERIES)" || (echo 'usage: make verify SERIES=2953533' && exit 2)
	$(PY) burn verify "$(SERIES)"

e2e: build
	$(WEB) npx playwright test

screenshots: ## Capture main screens into .data/screenshots (git-ignored) from a server on :3000
	$(WEB) npx tsx scripts/screenshots.ts

docs-screenshots: ## Public screenshots into docs/assets (server from `make try` on :3000; synthetic data only)
	$(WEB) $(DEMO_ENV) npx tsx scripts/docs-screenshots.ts

backtest: ## Does the comfort model know what players pick? (hit rates against simple baselines)
	$(WEB) npx tsx scripts/backtest.ts --json ../docs/backtest.json

bench: build synth ## Speed benchmarks into docs/benchmarks.json (synthetic, plus GRID data if ingested)
	$(WEB) $(DEMO_ENV) npx tsx scripts/bench.ts --label synthetic
	@if [ -f "$(BURN_DATA_DIR)/grid.sqlite" ]; then cd web && npx tsx scripts/bench.ts --label grid; else echo "no GRID database: synthetic only"; fi

site: synth ## Rebuild charts, BENCHMARKS.md, benchmark tables and the site demo from measured data
	$(WEB) $(DEMO_ENV) npx tsx scripts/build-site.ts

coverage: ## Coverage reports: pipeline (branch) and web domain + store (domain gate: 80% branches)
	$(PY) pytest --cov=burn --cov-branch --cov-report=term --cov-fail-under=80
	$(WEB) npx vitest run --coverage

clean:
	rm -rf web/.next web/test-results web/playwright-report pipeline/.pytest_cache pipeline/.coverage web/coverage \
	       pipeline/.mypy_cache pipeline/.ruff_cache
