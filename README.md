<p align="center">
  <img src="docs/assets/banner.jpg" alt="Burn Notice: Fearless draft war room for League of Legends coaches. Two facing rows of glowing cards, blue and red, with the cards between them burning away." width="100%">
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-338ced"></a>
  <img alt="Python 3.13" src="https://img.shields.io/badge/python-3.13-338ced">
  <img alt="Node 22" src="https://img.shields.io/badge/node-22-338ced">
  <img alt="Next.js 16" src="https://img.shields.io/badge/next.js-16-338ced">
  <img alt="Runs offline" src="https://img.shields.io/badge/runs-offline-e8ad45">
</p>

<p align="center">
  <a href="https://coldrazer.github.io/Burn-notice/">Website and playable demo</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#benchmarks">Benchmarks</a> ·
  <a href="METHODOLOGY.md">Methodology</a> ·
  <a href="ARCHITECTURE.md">Architecture</a>
</p>

Burn Notice helps League of Legends coaches draft a whole series, not just the next pick. Under
**Fearless draft**, a champion picked once is gone for both teams until the series ends, so every
pick spends something you can't get back. Burn Notice ranks each pick by what it wins now and
what it takes from the opponent later, and it re-ranks after every step of the draft.

It runs entirely on your laptop. Built for the
[Cloud9 x JetBrains Sky's the Limit hackathon](https://cloud9.devpost.com/), Category 2: Macro
Scouting & Draft Management.

![The War Room in game 3 of a best of five, with both teams' bans and picks, a champion grid with 20 Fearless locks, the Burn List and Pool Pressure](docs/assets/screenshots/war-room.png)

<sub>All screenshots use [synthetic data](#the-data): the teams, players and results are invented.</sub>

## What it does

| Panel | What it gives you |
| --- | --- |
| **Burn List** | Every pick you could make right now, ranked by its value over the rest of the series |
| **Pool Pressure** | How much of each opponent's top-eight comfort is still open for later games |
| **Series board** | The real 20-step pro draft order, Fearless locks checked on the server, undo across games |
| **Scout** | What they ban and first-pick, and how that shifts in games 3–5, always with the sample size |
| **Replay** | Load any recorded series onto the board, then step back and try something else |
| **Prep sheet** | A one-page printout to take on stage |

Drafting works from the keyboard: <kbd>⌘K</kbd>/<kbd>Ctrl K</kbd> to search, <kbd>Enter</kbd> to lock,
<kbd>Backspace</kbd> to undo, <kbd>1</kbd>–<kbd>5</kbd> to switch games.

### How the Burn List thinks

<img align="right" width="340" src="docs/assets/screenshots/burn-list.png" alt="Burn List with columns Now, Denies, Costs and Burn; Kog'Maw is first with 11.1">

**Burn = Now + Denies − Costs**

- **Now:** how comfortable your best player is on the champion.
- **Denies:** how much picking it shrinks the opponents' usable pools over the games still
  expected.
- **Costs:** how much it shrinks yours, because you can't pick it again either.

Of the champions still open in this draft, our roster plays Milio best (19.4), yet it ranks
eighth: using it now leaves us 9.5 worse off later. Kog'Maw is worth only 8.6 today, but it takes 2.5 from their
bot laner and costs us nothing, so it goes first.

Under Fearless a player needs one champion per remaining game. That makes a pick that removes
the pillar of a shallow pool worth far more than one that removes a champion among many. The
full model and its limits are in [METHODOLOGY.md](METHODOLOGY.md).

<br clear="right">

<table>
  <tr>
    <td width="50%"><img src="docs/assets/screenshots/scout.png" alt="Scouting page with ban, first-pick and late-series tables"><br><sub><b>Scout.</b> Every rate shows its count, so five games never look like fifty.</sub></td>
    <td width="50%"><img src="docs/assets/screenshots/replay.png" alt="List of recorded series with a Load onto board button for each"><br><sub><b>Replay.</b> Any recorded series, one click from the board.</sub></td>
  </tr>
</table>

## Quick start

You need `git`, [uv](https://docs.astral.sh/uv/) and Node.js 22. uv installs Python 3.13 itself.

```bash
git clone https://github.com/coldrazer/Burn-notice.git burn-notice
cd burn-notice
make setup     # Python and Node dependencies, plus the pre-commit data check
make try       # generates a synthetic season, builds the app, prints the War Room link
```

`make try` needs no match data. It keeps its files in `.data/demo`, apart from anything else.

### With the GRID data

Hackathon participants can run it on real pro matches. Clone the data **next to** this repo,
never inside it:

```bash
cd ..
git clone --filter=blob:none --sparse https://github.com/cloud9esports/stl-hackathon-2026-grid-starter.git
(cd stl-hackathon-2026-grid-starter && git sparse-checkout set lol meta)
cd burn-notice
make ingest    # builds .data/grid.sqlite
make icons     # optional: champion icons from Riot Data Dragon (needs network once)
make demo      # production build with three sample scenarios
```

The app listens on `127.0.0.1:3000` only. If the data lives elsewhere, copy `.env.example` to
`.env` and set `STL_DATA_DIR`. `OUR_TEAM_ID` picks the team you coach (default: Cloud9 Kia).

## Benchmarks

Measured on a small cloud machine with two CPU cores, on the production build and a real browser.
Run `make bench` to repeat them.

<!-- bench:start (generated by `make site`) -->
| Median / 95th percentile | GRID pro data | Synthetic season |
| --- | --- | --- |
| Data | 745 series, 1,740 games | 240 series, 733 games |
| Full ingest, nothing cached | **12.8 s** for 13.1 GB of JSON | 1.2 s |
| Enter key to updated board | **24 ms / 35 ms** | 15 ms / 22 ms |
| Pick checked and saved | 3.8 ms / 6.6 ms | 3.6 ms / 6.4 ms |
| War Room ready to draft, cold browser | 730 ms / 902 ms | 482 ms / 517 ms |
| One Burn List ranking | 0.19 ms / 0.37 ms | 0.14 ms / 0.27 ms |
| Replay every series through the rules engine | 1,716 games in 71 ms, **0 Fearless violations** | 733 games in 45 ms, 0 violations |
| 50 clients race to lock one step | 1 got it, 49 refused | 1 got it, 49 refused |
<!-- bench:end -->

![Median waits: saving a pick, updating the board, and loading the War Room](docs/assets/charts/wait.svg)

**Does the comfort score know what players will pick?** Partly. It beats counting a player's own
games, but it loses to a simpler signal: what everyone in that role is playing lately. Adding the
two together does best, so that's the next change to the model.

![Top-3 hit rate for five ranking methods](docs/assets/charts/backtest.svg)

All tables, methods and caveats: [BENCHMARKS.md](BENCHMARKS.md).

## The data

| | GRID pro data | Synthetic season |
| --- | --- | --- |
| What it is | LCK, LEC, LTA and LCS drafts, 2025–2026 | Ten invented teams from `burn synth` |
| Size | 745 series, 1,740 games, 34,702 bans and picks | 240 series, 733 games, 14,660 bans and picks |
| Who can use it | Hackathon participants and judges, until judging ends | Anyone |
| In this repository | Never | Generated on your machine |

The GRID license doesn't allow republishing the data, so only aggregate counts, timings and hit
rates from it appear here. `burn guard` runs
before every commit and blocks data by file name and by content, and the build is scanned for it
too. The synthetic season uses the same file format, draft order and Fearless rules, so the whole
pipeline runs on it unchanged. The app labels it on every page.

## How it's built

```mermaid
flowchart LR
  A["Match feeds<br/>GRID or synthetic"] -->|burn ingest| B[("grid.sqlite<br/>read-only")]
  B --> C["Next.js server"]
  D[("app.sqlite<br/>your scenarios")] <--> C
  E["Rules engine<br/>and scoring"] --- C
  E --- F["War Room<br/>in the browser"]
  C <--> F
```

- **Pipeline** (Python, Typer, SQLite): streams compressed feeds, infers roles from champions and
  swaps the finished database into place in one step.
- **Rules engine** (TypeScript, no I/O): one module decides what's legal in the browser, on the
  server and in the replay of every recorded series, so they can't disagree.
- **Web app** (Next.js 16, React 19, Drizzle, Zod): local only, no accounts, no outside calls.

## Checks

| Command | What it proves |
| --- | --- |
| `make check` | Lint, types, unit and integration tests, build, migrations up and down, no data in git |
| `make e2e` | The full draft loop, failure paths and security checks in a real browser |
| `make replay-check` | Every recorded series passes the rules engine |
| `make audit` | Scout numbers and the top Burn List row match a separate SQL calculation |
| `make backtest` | How often each ranking contained the real pick |

<details>
<summary><b>All commands</b></summary>

| Command | What it does |
| --- | --- |
| `make try` | The whole app on synthetic data |
| `make synth` | Only generate the synthetic season and its database |
| `make ingest` | Stream the GRID feeds into `.data/grid.sqlite` (cached per feed) |
| `make icons` | Cache champion squares from Riot Data Dragon (initials without it) |
| `make dev` / `make demo` | Development server / production build, both on 127.0.0.1:3000 |
| `make seed` | Three sample scenarios (re-running replaces them) |
| `make doctor` | Check the database: gaps, draft order, Fearless violations |
| `make scout TEAM="…"` | Scouting report in the terminal |
| `make verify SERIES=…` | Compare one raw feed with the database |
| `make guard` / `make hooks` | Check git history for match data / install the pre-commit check |
| `make backup` / `make restore FILE=…` | Save or restore your scenarios (stop the app to restore) |
| `make db-down` | Undo the newest scenario database migration |
| `make coverage` | Test coverage; fails below 80% |
| `make bench` / `make backtest` | Repeat the measurements |
| `make docs-screenshots` / `make site` | Rebuild the public screenshots, charts, tables and demo |
| `make screenshots` | Private screenshots of real data, kept out of git |

On Linux without Playwright's own browser, set `PW_CHROME_PATH=/usr/bin/google-chrome` for
`make e2e`, `make bench` and the screenshot commands.

</details>

<details>
<summary><b>Running, backups and rollback</b></summary>

- **Health:** `/api/live` answers while the process runs. `/api/health` answers 503 until data is
  loaded.
- **Logs:** the server prints one JSON line per event with a request id. The `burn` command appends
  to `.data/logs/burn.jsonl`.
- **Backup:** run `make backup` before upgrading. `make ingest` rebuilds `grid.sqlite`, so it needs
  none.
- **Rollback:** stop the app, run `make backup`, run `make db-down` once for each migration the
  older release doesn't have, check out that release, then `make setup && make demo`.

</details>

## Known limits

- The Burn List uses each team's current roster, even when you replay an older series.
- It can still suggest a champion for a player whose role you've already filled.
- Comfort comes from pro games only. Scrims and solo queue aren't in it.
- On a phone the War Room is read-only.

## More documentation

[Methodology](METHODOLOGY.md) ·
[Architecture](ARCHITECTURE.md) ·
[Schema](SCHEMA.md) ·
[Benchmarks](BENCHMARKS.md) ·
[Security](SECURITY_FINDINGS.md) ·
[Audit](FULL_AUDIT.md) ·
[Bugs found and fixed](DEBUG_LOG.md) ·
[Tools used](TOOLS.md)

## License

The code is [MIT-licensed](LICENSE). The match data, Riot's names and artwork, and the typeface have
their own terms: see [NOTICE.md](NOTICE.md).

Burn Notice isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or
anyone officially involved in producing or managing Riot Games properties. Riot Games and League of
Legends are trademarks or registered trademarks of Riot Games, Inc.
