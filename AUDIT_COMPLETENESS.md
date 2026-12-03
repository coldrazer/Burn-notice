# Completeness audit (Phase 4)

Run Dec 3, 2026 against commit `7424c54` plus the fixes below. Result: nothing in the app
only pretends to work. One real bug was found and fixed (first-pick counting); every v1
feature works end to end.

## 1. Scan for code that only pretends to work

| Pattern | Hits | Verdict |
| --- | --- | --- |
| `TODO` / `FIXME` / `HACK` / `XXX` | 0 | — |
| `mock` / `dummy` / `fake` / `lorem` | 0 in code (2 HTML `placeholder` attributes on inputs) | Fine |
| Hardcoded champion or team arrays instead of queries | 0 | — |
| Team id `47351` | `pipeline/src/burn/config.py:16`, `web/src/server/env.ts:11` | Fine: both are the `OUR_TEAM_ID` default |
| `setTimeout` / `sleep` | `pipeline/src/burn/icons.py:49` (retry backoff), `web/src/components/WarRoom.tsx:119` (toast auto-hide) | Fine: real timing, no faked latency |
| `href="#"` | `web/src/app/layout.tsx:35` (`#main` skip link) | Fine |
| Empty handlers or empty `catch` | 0 (every `catch` returns a state or a message) | — |

## 2. Scout panel recomputed by hand (`make audit`)

`web/scripts/audit.ts` picks 3 opponents at random (seeded) with 30+ games and recomputes
everything in plain SQL against `grid.sqlite`, then compares with
`web/src/domain/scout.ts`. Run with seeds 2026, 7, 11, 99, 3 and 5: 18 teams, all equal.

| Check (seed 2026) | SK Gaming | T1 | KT Rolster |
| --- | --- | --- | --- |
| Games | 69 = 69 | 114 = 114 | 114 = 114 |
| Top-5 ban counts | 29, 19, 17, 12, 12 | 39, 35, 27, 26, 25 | 51, 33, 31, 31, 27 |
| First-pick games | 29 = 29 | 54 = 54 | 59 = 59 |
| Top ban, games 1–2 vs 3–5 | Azir 25/64, 4/5 | Taliyah 32/85, 7/29 | Vi 40/88, 11/26 |

**Found and fixed:** SK Gaming had 29 first-pick games but only 28 picks at seq 7. Series
2748717 game 1 is one of the 17 drafts where GRID dropped an action, so every later seq is
shifted and the first pick sits at seq 6. First picks are now "the earliest pick of the game"
in both `web/src/domain/scout.ts` and `pipeline/src/burn/scout.py`, with a regression test.

Every insight carries its sample, e.g. "Bans Yone in 47 of 113 games (42%)".

## 3. One Burn List row recomputed by hand

The audit recomputes comfort for the top Burn List row in SQL, with recency weights from
SQLite's own `julianday` arithmetic instead of JavaScript dates, and compares with
`web/src/domain/scoring.ts`:

| Opponent (Bo5, game 1) | Champion | Now | Denies | Costs |
| --- | --- | --- | --- | --- |
| SK Gaming | Rell | 0.1456 = 0.1456 | 4.2405 = 4.2405 | 0.5822 = 0.5822 |

Agreement is within 1e-9 relative.

## 4. The loop, field by field

| Hop | Where | What is checked |
| --- | --- | --- |
| Champion click / Enter | `web/src/components/WarRoom.tsx:413`, `lock()` | Builds on the latest queued board; sends `{ gameNumber, seq, championId }` |
| Request body | `web/src/app/api/scenarios/[id]/actions/route.ts:6` | Zod: `gameNumber` 1–5, `seq` 1–20, `championId` string; bad input → 400 |
| Server rules | `web/src/server/scenarios.ts:190-204` | Current game and expected step must match (else 409); `lockAction` re-runs Fearless and the draft order |
| Row | `web/src/server/scenarios.ts:207`, table `scenario_action` | `scenario_id`, `scenario_game_id`, `seq`, `kind`, `team`, `champion_id`; unique `(scenario_game_id, seq)` |
| Reload | `web/src/server/scenarios.ts:75-87` | Rebuilds the series from rows in seq order |

Proven by the E2E suite: 20 keyboard locks typed without waiting, then a reload, must give
seqs 1–20 exactly; a doubled submit returns 409 and leaves one row.

## 5. Real series vs the raw feed

Cloud9 Kia's longest 2026 series is 2953533 (vs FlyQuest, LCS Split 2 2026 playoffs, 5 games).

- `make verify SERIES=2953533` re-reads the raw feed with no cache: all 5 games, 20 of 20
  actions each, match `grid.sqlite`.
- E2E › replaying it onto the board reproduces all 100 recorded picks and bans in order,
  with the right team for each.

## 6. v1 features

| Feature | Status | Evidence |
| --- | --- | --- |
| `burn ingest` / `doctor` / `scout` / `guard` | Works | `make ingest`, `make doctor` OK, `make scout`, `make check` runs guard |
| Extra: `burn icons`, `burn verify` | Works | 156/156 icons; verify OK |
| Scout filters (event, patch, side, last N) | Works | Blue 68 + red 45 = 113 games; last 10 → 10; LCS Split 3 2026 → 6; invalid params fall back to all |
| Series board: Bo1/3/5, side + first pick per game, hard Fearless, undo | Works | E2E loop, keyboard-only draft, unit tests |
| Pool Pressure | Works | Rendered per player; `scoring.test.ts` |
| Burn List | Works | `make audit` recomputation |
| Real-series replay | Works | E2E replay fidelity test |
| Saved scenarios (create, reload, delete with confirm) | Works | E2E |
| Prep sheet | Works | `/sheet/[id]` 200, printable light theme |

## Gates

- `make check`: exit 0, zero warnings.
- `make e2e`: 7 tests, green 3 runs in a row.
- `make audit`: OK for 6 seeds.
- `make replay-check`: 0 Fearless violations.
