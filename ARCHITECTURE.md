# Architecture

Burn Notice has two halves joined by a SQLite file: a Python pipeline that turns the GRID
starter data into `.data/grid.sqlite`, and a Next.js app that reads it and keeps the coach's
scenarios in `.data/app.sqlite`. The draft rules live in one pure TypeScript module used by
the browser, the server and the replay check alike.

```mermaid
flowchart LR
  A["GRID starter clone<br/>lol/*.jsonl.zst + meta/*.csv"] -->|burn ingest| B[(".data/grid.sqlite<br/>read-only")]
  B --> C["Next.js server<br/>pages + /api"]
  D[(".data/app.sqlite<br/>scenarios")] <--> C
  C --> E["Browser: War Room"]
  F["web/src/domain<br/>fearless · scoring · scout · replay"] --- C
  F --- E
  B -->|make replay-check| F
```

## Directory tree

```
burn-notice/
├── Makefile                 one-command jobs (setup, ingest, dev, check, demo, e2e)
├── pipeline/                Python 3.12+ (uv)
│   ├── src/burn/
│   │   ├── cli.py           `burn` command: ingest, doctor, scout, guard
│   │   ├── config.py        env + .env, path validation
│   │   ├── extract.py       stream one feed, keep only its final full state
│   │   ├── ingest.py        parallel extract (cached) -> temp DB -> atomic rename
│   │   ├── roles.py         infer player roles from champions
│   │   ├── schema.py        grid.sqlite schema
│   │   ├── doctor.py        data audit: gaps, draft order, Fearless
│   │   ├── scout.py         Markdown scouting report
│   │   └── guard.py         keep licensed data out of git
│   └── tests/               synthetic feeds only (no real data in the repo)
└── web/                     Next.js 16 App Router, TypeScript
    ├── src/domain/          pure logic, no framework or I/O imports
    │   ├── fearless.ts      draft order, Fearless locks, series flow, undo
    │   ├── scoring.ts       comfort, Pool Pressure, Burn List
    │   ├── scout.ts         tendencies with samples, findings
    │   └── replay.ts        replay a recorded series through the engine
    ├── src/server/          env, DB handles, queries, scenario store, page loaders
    ├── src/app/             pages (scenarios, war-room, scout, replay, sheet) + /api
    ├── src/components/      War Room and form client components
    ├── drizzle/             app.sqlite migrations
    ├── scripts/replay-check.ts
    └── e2e/                 Playwright loop tests
```

## Decisions and why

- **Two databases.** `grid.sqlite` is disposable and rebuilt from the data on every ingest;
  `app.sqlite` holds the coach's work and only changes through migrations. Rebuilding match
  data can never touch saved scenarios.
- **Python for the pipeline.** Feeds are zstd JSON Lines, 50-150x larger uncompressed. The
  extractor streams bytes and parses only the last few lines that carry a full series state
  (`includesFullState: true`), which already holds each game's 20 `draftActions` and every
  player's champion. 745 series take about 20 s cold on two cores, and 1-2 s from the
  per-feed cache in `.data/cache/extract`.
- **Atomic rebuilds.** Ingest writes `grid.sqlite.tmp` and renames it into place; the web app
  reopens the file when its inode changes.
- **One rules engine.** `web/src/domain/fearless.ts` is plain TypeScript. The browser uses it
  for instant feedback, the server re-runs it inside every write transaction, and
  `make replay-check` runs every real series through it.
- **No data in the build.** Next.js 16 with Cache Components prerenders anything that doesn't
  read runtime data, so every page loader and GET route calls `await io()` before touching
  SQLite, and pages stream behind `<Suspense>`. Paths to `.data` carry `turbopackIgnore` so
  output tracing never reaches the data. No web fonts are fetched (offline build).
- **Local only.** `dev` and `start` bind 127.0.0.1. There are no accounts and no secrets.

## What the data showed (and what changed from the blueprint)

- **Draft order follows the first-pick team, not blue side.** Since 2025 the team with the
  choice can take first pick on red side: 243 of 1,736 games did. Order relative to the
  first-pick team (F): bans F S F S F S · picks F S S F F S · bans S F S F · picks S F F S.
  `burn doctor` finds 2 of 1,723 complete drafts out of this order, both GRID recording
  anomalies (two labels swapped).
- **Hard Fearless is real.** Across all 570 multi-game series, no champion was picked twice.
  Bans do repeat between games, so bans never lock.
- **Roster order is not role order.** Cloud9 Kia's 2026 games list the support first. Roles
  are inferred from champions instead: P(role | champion) is learned from all games and each
  team-game gets the most likely assignment of its five players (5! options). The average
  player keeps one role in 98% of their games.
- Scenario actions store `team` as `us` / `them` rather than a team id, and draft actions
  carry no timestamp (think-time analysis is deferred).

## Scoring

```
weight(game)  = 0.5 ^ (days before the data's as-of date / 90)
comfort(p, c) = Σ weight × (0.5 + (wins + 2.5) / (games + 5))

Pool Pressure(p) = comfort of p's top-8 champions still pickable later / comfort of the top 8

Now(c)    = our most comfortable player's comfort on c, for this game
k         = games expected after this one: each game a coin flip from the
            current score (3.125 after game 1 of a Bo5; 0 without Fearless)
best_k(p) = sum of player p's k most comfortable open champions
            (a fractional k counts that share of the next one)
Denies(c) = Σ over opponents: best_k(p) − best_k(p without c)
Costs(c)  = Σ over us:        best_k(p) − best_k(p without c)
Burn(c)   = Now + Denies − Costs
```

Recency is measured from the data's as-of date (`build_info.data_as_of`), not today, so a
dataset that ends in October still scores its last games as fresh. Once a game's draft is
complete, the Burn List plans the next game (`planningContext`).

Under hard Fearless each player needs one champion per remaining game, so Denies and Costs
measure how much a pick shrinks a player's *usable* pool, not how much they like it: taking
a pillar from a shallow pool hurts, taking one of many barely does. All three terms are in
comfort units for the same games, so they compare directly. (Until Dec 5, Denies was the
opponents' total comfort × the maximum games left, which let it swamp Now early in long
series: see FULL_AUDIT.md F1.)

## Synthetic data and the public pages

`burn synth` writes an invented season in the GRID repo's file layout, with a `SYNTHETIC` marker.
Ingest copies the marker into `build_info.synthetic`, the app shows a notice on every page, and
`/api/health` reports it. `make try` keeps all of it in `.data/demo`.

Nothing on the public pages comes from GRID data except aggregate counts and timings:

- `make docs-screenshots` refuses to run unless the server's database is synthetic.
- `make bench` and `make backtest` write only timings, counts and hit rates to `docs/*.json`.
- `make site` turns those files into `BENCHMARKS.md`, the charts and the tables in the README and
  `docs/index.html`, and bundles the playable demo from `web/src/domain` with synthetic pools.

The GitHub Pages site is the static `docs/` folder. It loads nothing from other hosts.

## Observability

- **Web**: one JSON object per line on stdout/stderr (`ts`, `level`, `msg`, fields). Every
  request carries an `x-request-id` (generated by `proxy.ts` unless the client sent a valid
  one) that appears in each log line for that request and in the response header. Keys that
  look like secrets are redacted. Errors reach the client as a short message and an error
  code; stack traces and SQLite messages stay in the log.
- **CLI**: `.data/logs/burn.jsonl`, one line per event with a `run_id` per invocation.
  For example, `jq 'select(.event=="ingest_finished")' .data/logs/burn.jsonl` compares runs.
- **Probes**: `GET /api/live` is 200 while the process runs. `GET /api/health` is the
  readiness check: 200 with build info and counts, 503 `no_data` before `make ingest`.
- **UI**: each War Room panel has its own error boundary, so a render error in one panel
  doesn't blank the board.
