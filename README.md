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
- **Burn List:** Burn = Now + Denies − ½ Costs (see [ARCHITECTURE.md](ARCHITECTURE.md)).
- **Replay:** load any real series from the GRID data onto the board.
- **Prep sheet:** a printable one-pager.
- **Keyboard first:** ⌘/Ctrl K search, Enter locks the first match, Backspace undoes, 1–5 switch
  games, Esc clears. Picks queue in order, so fast typing never drops one.

Everything runs on your machine, offline after one ingest.

## Quick start

You need `git`, [uv](https://docs.astral.sh/uv/) and Node.js 22+.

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
make dev       # http://127.0.0.1:3000
```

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
| `make e2e` | Playwright end-to-end loop (needs `make ingest` first) |

On Linux without Playwright's bundled browser, run e2e with
`PW_CHROME_PATH=/usr/bin/google-chrome make e2e`.

## Data and license

Match data is provided by [GRID](https://grid.gg) through the hackathon's starter repo and
is licensed only for building and judging hackathon projects. This repo never contains it:
`.gitignore` and `burn guard` block feeds, CSV copies and every database built from them,
and the web build reads the database at request time so no data is baked into `.next`.

Burn Notice isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot
Games or anyone officially involved in producing or managing Riot Games properties. Riot
Games and League of Legends are trademarks or registered trademarks of Riot Games, Inc.
