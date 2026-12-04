# Debug log

Bugs found while building and hardening Phases 1–2, newest first. Each has a regression test
or a check that runs in `make check` / `make replay-check`.

| # | Bug | Root cause | Fix | Regression test |
| --- | --- | --- | --- | --- |
| 17 | `make demo` failed with a confusing EADDRINUSE when a previous server still held port 3000 (Phase 8 fresh-clone test) | The build ran, then `next start` died on the busy port, so the error scrolled past | `demo-prep` checks 127.0.0.1:3000 before starting and says what to do | Manual: demo-prep with a listener on :3000 exits 1 with the message; without one it prints the War Room link |
| 16 | A server started before `make ingest` could never be health-checked (Phase 7) | `/api/health` checks readiness and answers 503 without `grid.sqlite`, so a supervisor (or Playwright's `webServer`) saw a live process as dead | Split liveness from readiness: `/api/live` is 200 while the process runs; `/api/health` stays the readiness check | `e2e/nodata.spec.ts` runs a second server with an empty data dir: pages show the no-data state, the API answers 503 `no_data`, `/api/live` 200 |
| 15 | Reloading the War Room right after fast keyboard locking lost the last picks (Phase 6) | The board updates optimistically; reload or navigation aborted saves still queued | "Saving… / All saved" indicator; the browser warns before leaving while saves are queued | E2E waits for "All saved" before reloading; keyboard test green 15/15 repeated |
| 14 | Upgrading app.sqlite would have deleted every saved game and draft action (Phase 5) | Adding CHECK constraints rebuilds tables; Drizzle drops `scenario` with foreign keys ON (its `PRAGMA foreign_keys=OFF` is ignored inside the migration transaction), so `ON DELETE CASCADE` wiped the children: 81 actions → 0 in the test | Migrations run with foreign keys OFF, then `PRAGMA foreign_key_check`, then ON (`web/src/server/migrations.ts`) | `make migrate-check` (up → down → up on seeded data, plus a control run showing the loss) |
| 13 | Scout missed a first pick for SK Gaming (Phase 4 audit) | First picks were counted only at seq 7, but GRID dropped an action in a few drafts, shifting the first pick to seq 6 | First pick = the earliest pick of the game, in both the web scout and `burn scout` | `scout.test.ts` › finds the first pick even when a dropped action shifted the seqs; `make audit` |
| 12 | Fast keyboard locking silently dropped picks (Phase 3) | Locks were refused while the previous save was in flight, but the optimistic board already showed the next step | One ordered action queue: each lock builds on the latest optimistic state; the board reloads from the server if any change fails | `e2e` › a full game 1 draft can be locked by keyboard alone (20 Enters without waiting, then reload) |
| 11 | Build failed: `usePathname()` outside `<Suspense>` (Phase 3) | Cache Components prerenders the layout; the nav rail reads the URL | Nav rail renders in `<Suspense>` with a static fallback of the same links | `make check` build |
| 10 | `/scenarios` overflowed at 390 px (Phase 3) | Grid items default to `min-width: auto`, so a long scenario name widened the column | `min-w-0` on the grid columns | Overflow scan at 390/768/1280/1440 px |
| 9 | Replay check reported a Fearless violation in series 2754353 game 3 that `burn doctor` didn't | GRID recorded game 2 seq 12 as a ban and seq 13 as a pick. Replay relabelled the action with the order's kind, so a banned champion became a "pick" and a lock | Order anomalies are recorded with their recorded kind and team (`recordUnchecked(…, as)`) | `replay.test.ts` › keeps a recorded ban as a ban when the recording breaks the order |
| 8 | Drafts missing an action showed up as dozens of order anomalies | Replay ran the incomplete draft, so every later action was one step off | Incomplete drafts are flagged and skipped before replay; order anomalies dropped from 15 to the real 2 | `replay.test.ts` › stops at gaps and incomplete drafts |
| 7 | One rejected action made the rest of a replayed draft fail | A Fearless failure left its slot empty, shifting every later step | The recorded action still occupies its slot (`recordUnchecked`) | `replay.test.ts` › flags a champion picked twice as a Fearless problem (expects exactly one problem) |
| 6 | Burn List kept scoring the finished game after its draft completed | It used the current game's open slots even with no slots left | `planningContext()` plans the next game once the draft is complete, with that game's Fearless locks and games left | `fearless.test.ts` › plans the next game once the current draft is complete |
| 5 | Turbopack warned that `env.ts` traced the whole project into the build | `path.join(process.cwd(), "..", ".data")` is dynamic filesystem access | `turbopackIgnore` on runtime data paths; verified `.next` traces never mention `.data` | `make check` builds with zero warnings |
| 4 | Build would need network access | The scaffold loaded Geist from Google Fonts at build time | System font stack | Offline `next build` in `make check` |
| 3 | Roles were wrong for Cloud9 Kia (support listed as top) | GRID lists 2026 rosters in no fixed order; slot index is not role | Infer roles from champions with a two-round assignment over all games | `test_pipeline.py` › test_infer_roles_fixes_shuffled_roster |
| 2 | Player names like `"Loki "` | Trailing spaces in the source names | Strip team and player names on ingest | `test_pipeline.py` › test_ingest_builds_database |
| 1 | Draft order looked wrong for some games (team on red side banning first) | The engine assumed blue side drafts first; since 2025 first pick is chosen separately from side | Draft order is relative to the first-pick team; side is stored separately per game | `fearless.test.ts` › assigns steps to the first-pick team, whatever its side; `burn doctor` (2 of 1,723 out of order) |

## Checks for agent-typical bugs

| Risk | Status |
| --- | --- |
| Blue and red swapped between `game` and `draft_action` | `burn doctor`: 0.1% of drafts out of first-pick order (the 2 recording anomalies) |
| Team names used where IDs are required | All joins and scenario rows use GRID ids; names only for display |
| Bans treated as Fearless locks | `fearless.test.ts` › locks picks by either team, not bans |
| Undo across a game boundary | `fearless.test.ts` › undoes a game start, then the winner, then actions; E2E undo step |
| `game_number` off by one | `replay-check` replays 1,716 games in order; gaps are reported |
| A Bo3 continuing after 2 wins | `fearless.test.ts` › ends a Bo3 at 2 wins and a Bo5 at 3 |
| State lost on reload | E2E reloads mid-series and checks score, step and locks |
| A double click locking two actions | Client sends the step it fills; the server returns 409 for a stale step (E2E API test) |
| Unawaited DB writes | better-sqlite3 is synchronous; each change is one transaction |
| UTC shown unconverted | Times shown as dates or labelled UTC |
| NaN scores for a player with 0 games | `scoring.test.ts` › is zero with no games and never NaN |
