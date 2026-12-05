# Burn Notice

A local Fearless draft war room for League of Legends coaches, built for the
[Cloud9 x JetBrains "Sky's the Limit" hackathon](https://cloud9.devpost.com/) (Category 2:
Macro Scouting & Draft Management).

Pick an opponent, step through a Bo3 or Bo5 under **hard Fearless** rules, and watch each
opponent player's comfort pool shrink as champions get locked. The **Burn List** ranks the
champions you could pick right now by how much they also take away from the opponent in the
games that can follow.

- **Scout panel:** the opponent's most repeated bans and first picks, and how their bans
  shift in games 3–5, every number with its sample ("banned in 47 of 113 games").
- **Series board:** the 20-step pro draft order, side and first pick chosen per game,
  Fearless locks enforced on the server, undo across games.
- **Pool Pressure:** the share of each player's top-8 comfort still open for later games.
- **Burn List:** Burn = Now + Denies − Costs, where Denies and Costs are how much a pick
  shrinks each player's usable pool over the games expected to follow (see
  [METHODOLOGY.md](METHODOLOGY.md)).
- **Replay:** load any real series from the GRID data onto the board.
- **Prep sheet:** a printable one-pager.
- **Keyboard first:** ⌘/Ctrl K search, Enter locks the first match, Backspace undoes, 1–5 switch
  games, Esc clears. Picks queue in order, so fast typing never drops one.

Everything runs on your machine, offline after one ingest.

## Quick start

About five minutes on a laptop. You need `git`, [uv](https://docs.astral.sh/uv/) and Node.js 22
(`.nvmrc`); uv installs Python 3.13 (`.python-version`) by itself.

```bash
mkdir hackathon && cd hackathon
# 1. The licensed GRID data, cloned NEXT TO this repo (never inside it)
git clone --filter=blob:none --sparse https://github.com/cloud9esports/stl-hackathon-2026-grid-starter.git
(cd stl-hackathon-2026-grid-starter && git sparse-checkout set lol meta)
# 2. This repo
git clone https://github.com/coldrazer/Burn-notice.git burn-notice && cd burn-notice
make setup     # uv sync + npm ci + pre-commit data guard
make ingest    # builds .data/grid.sqlite (about 20 s cold, 2 s cached)
make icons     # optional: champion icons from Riot Data Dragon (needs network once)
make demo      # production build, seeded with 3 scenarios, prints the War Room link
```

`make dev` runs the hot-reloading dev server instead. Both listen on `127.0.0.1:3000` only;
Ctrl+C stops the server cleanly (it checkpoints and closes the scenario database).

If the data lives elsewhere, copy `.env.example` to `.env` and set `STL_DATA_DIR`.
`OUR_TEAM_ID` defaults to Cloud9 Kia (`47351`).

## Commands

| Command | What it does |
| --- | --- |
| `make ingest` | Stream the GRID feeds into `.data/grid.sqlite` (cached per feed) |
| `make icons` | Cache champion squares from Riot Data Dragon in `.data/icons` (monogram tiles without it) |
| `make doctor` | Check the database: gaps, draft order, Fearless violations |
| `make scout TEAM="Team Liquid Alienware"` | Markdown scouting report in the terminal |
| `make guard` | Fail if licensed data is tracked, staged or anywhere in git history (paths and file contents) |
| `make hooks` | Install `burn guard` as the git pre-commit hook (`make setup` does this) |
| `make dev` / `make demo` | Dev server / production build, both on 127.0.0.1:3000 |
| `make check` | ruff, mypy, pytest, Next build, tsc, ESLint, Vitest, schema drift, migration up/down/up, SCHEMA.md check, then `burn guard` |
| `make seed` | Three realistic scenarios against real opponents (re-running replaces them) |
| `make replay-check` | Replay every recorded series through the Fearless engine |
| `make audit` | Recompute Scout numbers and a Burn List row in plain SQL and compare with the app |
| `make verify SERIES=2953533` | Re-read one raw feed and compare its drafts with the database |
| `make e2e` | Playwright end-to-end: the loop, failure paths, security (needs `make ingest` first) |
| `make coverage` | Coverage reports; fails under 80% (pipeline) or 80% domain branches (web) |
| `make backup` / `make restore FILE=…` | Copy saved scenarios to `.data/backups/`, or restore one (stop the app first) |
| `make db-down` | Roll the scenario database back one migration (before checking out an older release) |
| `make screenshots` | Capture the main screens into `.data/screenshots/` from a running server |

On Linux without Playwright's bundled browser, run e2e with
`PW_CHROME_PATH=/usr/bin/google-chrome make e2e`.

## Running it

This is a local tool: one coach, one laptop, no accounts. There is no hosted deployment; the
GRID license doesn't allow putting the data on a server. To run a release:

1. `git checkout <tag>` then `make setup && make ingest && make demo`.
2. Health: `curl 127.0.0.1:3000/api/live` (process up) and `/api/health` (data loaded; 503
   `no_data` before `make ingest`).
3. Logs: the server prints one JSON line per event with an `x-request-id`; the CLI appends to
   `.data/logs/burn.jsonl` with a `run_id`.

**Backups.** `make backup` before upgrading. `grid.sqlite` needs none: `make ingest` rebuilds
it from the data repo.

**Rollback.** Stop the app, `make backup`, then `make db-down` once for each migration the
older release doesn't have (see `web/drizzle/meta/_journal.json`), `git checkout <older tag>`,
`make setup && make demo`. If anything goes wrong, `make restore FILE=.data/backups/<file>`.
Both paths are tested: see [MVP_LAUNCH_AUDIT.md](MVP_LAUNCH_AUDIT.md).

## More

- [METHODOLOGY.md](METHODOLOGY.md): the approach, the scoring model and how it was validated
- [ARCHITECTURE.md](ARCHITECTURE.md), [SCHEMA.md](SCHEMA.md): how it's built
- [SECURITY_FINDINGS.md](SECURITY_FINDINGS.md), [DEBUG_LOG.md](DEBUG_LOG.md),
  [AUDIT_COMPLETENESS.md](AUDIT_COMPLETENESS.md), [MVP_LAUNCH_AUDIT.md](MVP_LAUNCH_AUDIT.md)
- [TOOLS.md](TOOLS.md): which tools built which parts

## Data and license

The code is MIT-licensed ([LICENSE](LICENSE)).

Match data is provided by [GRID](https://grid.gg) through the hackathon's starter repo and
is licensed only for building and judging hackathon projects. This repo never contains it:
`.gitignore` and `burn guard` block feeds, CSV copies and every database built from them,
and the web build reads the database at request time so no data is baked into `.next`.

Burn Notice isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot
Games or anyone officially involved in producing or managing Riot Games properties. Riot
Games and League of Legends are trademarks or registered trademarks of Riot Games, Inc.
