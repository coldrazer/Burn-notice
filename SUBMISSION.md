# Devpost submission draft

Paste into the Devpost form field by field. Sections marked **TEAM** must be written from what
you actually did; don't submit them as placeholders.

## Tagline

A Fearless draft war room: every pick ranked by what it wins now and what it burns for the
opponent in the games still to come.

## Inspiration

Fearless draft turned every pick into a shared, non-renewable resource across a series. Prep
for it still happens in spreadsheets that go stale the moment a draft goes off-script. We
wanted the sheet to keep up with the draft.

## What it does

- **Scout panel:** the opponent's repeated bans and first picks, and how bans shift in games
  3–5, each with its sample size.
- **Series board:** the real 20-step pro draft order (it follows the first-pick team, not blue
  side), hard Fearless locks enforced on the server, undo across games.
- **Burn List:** ranks every pickable champion by Burn = Now + Denies − Costs: the value of
  the pick now, plus how much it shrinks the opponents' usable pools over the games expected
  to follow, minus how much it shrinks ours.
- **Pool Pressure:** the share of each opponent player's top-8 comfort still open.
- **Replay** any real series onto the board, and a **printable prep sheet**.
- **Keyboard first:** ⌘K search, Enter locks, Backspace undoes, 1–5 switch games.
- Runs locally and offline after one ingest of the GRID data.

## How we built it

- **Pipeline (Python 3.13, uv, Typer):** streams the zstd JSON Lines feeds, reads only the
  final full series state, infers roles from champions, and builds a SQLite database
  atomically. Checks: `burn doctor`, `burn verify`, `burn guard` (keeps the licensed data out
  of git, by path and by file content).
- **Rules engine (TypeScript, no I/O):** one module shared by the browser, the server's write
  transactions and a replay of every real series.
- **Web (Next.js 16, React 19, Tailwind 4, Drizzle, better-sqlite3, Zod):** loopback-only,
  CSP, CSRF and DNS-rebinding protection, structured JSON logs with request ids.
- **Tests:** pytest, Vitest (domain and integration on real SQLite), Playwright end-to-end,
  including failure paths and security checks; 3 green runs in a row.
- **JetBrains tools (TEAM):** which IDE/Junie/Air you used, for which user-facing feature,
  and how it helped. Link or attach screenshots. See TOOLS.md.

## Methodology

See [METHODOLOGY.md](METHODOLOGY.md): getting the draft rules right against real data first,
one shared rules engine, comfort as recency-weighted volume × shrunk win rate, and Burn as the
series-level cost of each pick. Validated by replaying every recorded series (0 Fearless
violations), SQL cross-checks of the Scout and Burn List numbers, and a feed-level
verification of a full Bo5.

## Challenges we ran into

- The draft order isn't blue-first: first pick can be on red side. The data proved it.
- Roster order isn't role order, so roles had to be inferred from champions.
- Fast keyboard drafting dropped picks until locks went through one ordered queue.
- Adding database constraints would have cascade-deleted saved drafts; migrations now run with
  foreign keys off and verify them after.

## Accomplishments we're proud of

- Zero Fearless violations when replaying every real series through our engine.
- A Bo5 replay reproduces all 100 recorded picks and bans.
- The licensed data never enters the repo or the build, and that's enforced by tests.

## What we learned

**TEAM:** in your own words.

## What's next

- Roster as of the replayed series' date; a soft-Fearless mode.
- Scrim data import, so comfort reflects practice as well as stage games.

## Built with

python, uv, typer, sqlite, typescript, next.js, react, tailwind-css, drizzle, zod, vitest,
playwright, **TEAM:** the JetBrains tools you used

## Testing instructions for judges

The GRID data license doesn't allow hosting the data, so Burn Notice runs locally:

```bash
git clone --filter=blob:none --sparse https://github.com/cloud9esports/stl-hackathon-2026-grid-starter.git
(cd stl-hackathon-2026-grid-starter && git sparse-checkout set lol meta)
git clone https://github.com/coldrazer/Burn-notice.git burn-notice && cd burn-notice
make setup && make ingest && make demo     # needs git, uv, Node 22
```

To try it without the GRID data, run `make setup && make try` instead: it generates an invented
season. The website has a playable demo: https://coldrazer.github.io/Burn-notice/

Open the link `make demo` prints (http://127.0.0.1:3000/war-room/…). No login.
