# Full audit

Date: Dec 5, 2026 · Commit audited: `3648e97` · Production build (`next start`), real GRID data.

**Summary.** No high-severity issues. The data is correct (checked independently of the
pipeline), the security boundary held against every probe, and the app is fast and
accessible. The most important finding is about the product, not the code: early in a long
series the Burn List ranks picks mostly by what the opponents like, not by what we play well
(F1). The launch blockers in [MVP_LAUNCH_AUDIT.md](MVP_LAUNCH_AUDIT.md) (JetBrains use, public
repo, video) are unchanged.

## Status: all findings fixed (Dec 5, 2026)

| # | Fix | Verified by |
| --- | --- | --- |
| F1, F2 | Denies and Costs are each player's loss in best-k comfort over the games *expected* to follow (coin-flip games from the current score; 0 without Fearless, which was also being charged). Burn = Now + Denies − Costs. LYON game 1: the top 10 now holds 7 of our 10 most comfortable picks (was 1); median Now 4.3 (was 1.8) | 6 new unit tests; `make audit` recomputes the top row from SQL pools and checks 3.125 expected games against the closed form; DEBUG_LOG #18 |
| F3 | Undo sends the game state it expects; a mismatch answers 409 and changes nothing. Undo is optimistic in the client, so repeated Backspace still chains | Store test and E2E; DEBUG_LOG #19 |
| F4 | `make drift-check`, `migrate-check`, `schema-check`, `build-scan` are standalone targets | Each runs on its own |
| F5 | The whole Host header must name this machine | `proxy.test.ts` (12 lookalikes); probe: `[::1]evil.com` → 421 |
| F6, F7 | The proxy 404s pages for missing scenarios and teams before streaming; styled `not-found` page with a link back | E2E (4 URLs → 404, link works); axe clean |
| F8 | Hidden h2 on the draft board | axe clean on every page, light/dark × 1440/390 px |
| F9 | Scout query starts from the team's games via the per-side indexes: median 7.8 → 1.8 ms, same rows for all 45 teams | Benchmark over all teams |
| F10 | `BURN_APP_DB`, `BASE_URL` in `.env.example` | — |

After the fixes: `make check` exit 0, E2E 20/20 three runs in a row, coverage domain branches 84.1%.

## Findings (as audited)

| # | Severity | Finding | Evidence | Suggested fix |
| --- | --- | --- | --- | --- |
| F1 | Medium | **Burn List weighting: Denies swamps Now early in a series.** Now is one player's comfort; Denies is the opponents' *total* comfort × games left (4 in game 1 of a Bo5) | Prep sheet, game 1 Bo5 vs LYON: #1 pick Milio has Now 0.6, Denies 9.7. The top-10 pick with the most Now (Renekton, 4.7) ranks 10th. `web/src/domain/scoring.ts:152-158` | Put Now and Denies on one scale: multiply Now by the games it affects, or take each opponent's comfort relative to their own pool, and weight future games by the chance they're played (F2). Then check the top 10 with a coach |
| F2 | Low | "Games left" is the maximum that *could* be played, so denial is overvalued in lopsided series (e.g. 2–0 in a Bo5) | `fearless.ts:326-329` (documented as "the most games that can still follow") | Weight each future game by the probability the series reaches it |
| F3 | Low-medium | **Undo has no version guard.** Locks carry the expected step (stale ones get 409); undo doesn't, so a stale second tab undoes an action it never displayed | Route takes no expected state (code reading); 10 concurrent undos on a 1-action scenario gave 1×200, 9×409, so each request undoes whatever is last at that moment. `web/src/app/api/scenarios/[id]/undo/route.ts:8` | Send the expected last `(gameNumber, seq)`; answer 409 if it differs |
| F4 | Low | Docs tell readers to run `make migrate-check`, `make drift-check`, `make schema-check`, `make build-scan`; none of them is a make target (they run inside `make check`) | `PROGRESS.md:88-106`, `SCHEMA.md:3,186`, `SECURITY_FINDINGS.md:15,21`, `DEBUG_LOG.md:11` | Add the four as make targets (one line each) |
| F5 | Low | The host allowlist accepts `Host: [::1]<anything>` (it only reads up to `]`). A browser can't send that host, so DNS rebinding isn't possible; it's a loose check | `curl -H 'Host: [::1]evil.com' /api/health` → 200. `web/src/proxy.ts:18-20` | Match the whole host: `^(127\.0\.0\.1\|localhost\|\[::1\])(:\d+)?$` |
| F6 | Low | No custom `not-found` page. Next's stock 404 sets body text to black, so the "Burn Notice" title in the dark nav rail drops to 1.14:1 contrast; the 404 also isn't styled like the app | axe, `/nope`, light mode: `color-contrast` serious ×2 | Add `web/src/app/not-found.tsx` using the app's tokens and a link to Scenarios |
| F7 | Low | Unknown scenarios render the not-found message with HTTP 200 (already MVP_LAUNCH_AUDIT P1-5) | `/war-room/<unknown uuid>` → 200 | Call `notFound()` before the Suspense boundary streams |
| F8 | Low | War Room heading order jumps from h1 to h3 (draft board team columns) | axe `heading-order` (moderate), all 4 scheme × viewport combinations | Make the board's column headings h2, or add an h2 for the board |
| F9 | Info | The War Room's draft-history query scans all of `draft_action` (35k rows, about 9 ms per load) | SQL profile: `SCAN d`; whole War Room load about 20 ms of SQL | Fine at this size; an index on `draft_action(team_id)` if the data grows |
| F10 | Info | `BURN_APP_DB` (test override) and `BASE_URL` (screenshots) aren't in `.env.example` | env scan | Add one line each |

## What was checked and passed

| Area | What was done | Result |
| --- | --- | --- |
| Gates | `make check`, `e2e`, `coverage`, `replay-check`, `audit`, `doctor`, `guard --history` | All pass, zero warnings; E2E 18/18; coverage: domain branches 82.5%, pipeline 85% |
| Data, independent | A separate reader (no pipeline code) re-derived all 745 feeds and compared them with `grid.sqlite` | 1,740/1,740 games, 34,702/34,702 draft actions, sides, winners, first pick: all match. The 18 "player differences" are the feed's empty champion id stored as NULL, which is intended |
| Data, pipeline | `burn verify` on 60 random series | 60/60 OK (note: this reuses the ingest parser, so it checks the write path, not parsing) |
| Data, roles | Role inference over all team-games | 3,463/3,480 have exactly one player per role; the 17 others are six-player games with one sub. Players keep their main role in 97% of games. FK and integrity checks clean |
| Security, about 40 probes | Host/rebinding (6 variants), Origin (null, lookalike, other port), Sec-Fetch-Site, 4 non-JSON content types, cross-origin DELETE, 20 KB body (with and without length), deep nesting, invalid JSON, extra keys, `__proto__`, path traversal on icons (3 encodings), SQL-ish and 10 KB ids, wrong methods, CORS preflight, header injection in `x-request-id` | All refused with the right status except F5. No `Access-Control-Allow-*` headers. A reflected `<script>` in a URL stays encoded |
| Security, headers | Pages and API | CSP, `frame-ancestors 'none'`, nosniff, `X-Frame-Options: DENY`, `no-referrer`, COOP/CORP, Permissions-Policy, `no-store` on APIs |
| Concurrency | 20 simultaneous locks on one step | 1×200, 19×409, 1 action stored, no server errors |
| SQL | Every dynamic query | Parameterized; cursors are bound, not spliced in |
| Dependencies | `npm audit` (all, including dev), `pip-audit` | 0 known vulnerabilities |
| Licenses | Production npm dependencies | MIT/Apache/ISC/BSD, plus LGPL libvips (optional, dynamically linked image dependency of Next) and CC-BY caniuse data: fine for an MIT project |
| Accessibility | axe-core (WCAG 2.2 AA + best practice) on 9 pages × light/dark × 1440/390 px | Clean except F6 and F8. No horizontal overflow at 390 px; no console errors apart from the expected 404 |
| Performance | Server, 10 runs per route | All pages under 65 ms total (War Room 47 ms p50, 315 KB HTML); APIs about 3 ms |
| Performance | Browser, War Room | 501 KB JS; DOM ready 225 ms; a lock shows on the board in 110 ms and is saved in 131 ms; icons cached 24 h |
| Print | Prep sheet to PDF, Letter | One page, nav hidden, all sections present |
| Code | Escape hatches | No `any`, `@ts-ignore`, `eslint-disable`, non-null assertions, `innerHTML` or empty catches |
| Repo hygiene | Tracked files, ignore rules | No binaries beyond the favicon; `.data`, `.next`, coverage, test reports and screenshots all ignored |
| License compliance | Every tracked file scanned for real names and ids from the data | 33 small excerpts in 13 files (team and player names, 4 series ids, 1 champion id); no stats rows, no data files |

## Not covered

- A coach using it in a real draft. F1 is the kind of problem only that finds.
- Windows: the app was only run on Linux (macOS paths are standard Node/uv).
- Screen readers: axe checks markup, not the actual VoiceOver/NVDA experience.
