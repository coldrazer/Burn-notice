# Progress

Blueprint: *Burn Notice - Birth-to-MVP Blueprint* (8 phases). Submission target Jan 11, 2027;
deadline Jan 12, 2027 11:00 AM PST.

| Phase | Status |
| --- | --- |
| 1 Foundation & Core Build | Done (Dec 3, 2026) |
| 2 Debug & Self-Heal | Done (Dec 3, 2026) |
| 3 UI/UX | Done (Dec 3, 2026) |
| 4 Completeness Audit | Done (Dec 3, 2026) |
| 5 Database Schema & Integrity | Done (Dec 3, 2026) |
| 6 Security, Data License & Abuse | Done (Dec 3, 2026) |
| 7 Testing, Errors & Observability | Done (Dec 3, 2026) |
| 8 Launch Gate | Done for the software (Dec 4, 2026); 3 submission P0s are the team's |

## Phase 1: Foundation & Core Build

**Built**

- `pipeline/` (`burn` CLI): `ingest` (parallel, cached, atomic), `doctor`, `scout`, `guard`;
  role inference from champions; 16 pytest tests on synthetic feeds.
- `web/src/domain/`: `fearless.ts` (first-pick-team draft order, hard Fearless, undo,
  `planningContext`), `scoring.ts` (comfort, Pool Pressure, Burn List), `scout.ts`,
  `replay.ts`; 32 Vitest tests.
- `web/`: pages `/scenarios`, `/war-room/[id]`, `/scout/[teamId]`, `/replay`, `/sheet/[id]`;
  API `/api/scenarios[/id[/actions|undo|winner|games]]`, `/api/replay`, `/api/health`;
  `app.sqlite` via Drizzle migration `0000_init`.
- Root `Makefile`, `.env.example`, `.gitignore`, `README.md`, `ARCHITECTURE.md`.

**Commands and results (Dec 3, 2026)**

| Command | Result |
| --- | --- |
| `make ingest` | 745/745 series, 1,740 games, 34,702 draft actions, 17,417 player-games; 18 s cold, 1.4 s cached |
| `make doctor` | OK: 0 Fearless violations in 570 multi-game series; 2 of 1,723 drafts out of order (recording anomalies); 17 incomplete drafts; first pick on red side in 243 games |
| `make check` | exit 0, zero warnings (ruff, ruff format, mypy strict, pytest 16, next build, tsc, ESLint `--max-warnings 0`, Vitest 32, burn guard) |
| `make scout TEAM="Cloud9 Kia"` | Report with samples; roles Thanatos top, Blaber jungle, Loki/APA mid, Tactical bot, Vulcan support |
| API smoke (curl) | Full Game 1, winner, Game 2; Fearless lock 409, ban reuse allowed, unknown champion 409, bad input 400, stale step 409, undo across games |
| Replay C9 vs FlyQuest (LCS Split 2 2026 playoffs, 5 games) | Loaded onto the board; prep sheet shows FlyQuest's support at 0% comfort left by game 5 |

## Phase 2: Debug & Self-Heal

| Command | Result |
| --- | --- |
| `make replay-check` | OK: 1,716 real games replayed, 0 Fearless violations, 2 games out of order (0.11%), 17 incomplete drafts skipped |
| `make e2e` (Playwright, Chrome) | 2 passed, three runs in a row: cold-start loop (create, 20-step draft, winner, game 2, Fearless lock, reload, undo) and the stale/double submit returning 409 |
| `make check` | exit 0, zero warnings |

Nine bugs fixed, each with a regression test: see [DEBUG_LOG.md](DEBUG_LOG.md).

## Phase 3: UI/UX

- `burn icons` caches Data Dragon champion squares (156/156 matched by name), served locally
  by `/api/icons/[id]`; monogram tiles without the cache.
- Semantic tokens (dark default, light and print), focus rings, reduced motion, 44px targets,
  no raw colours in components; left nav rail; `/scout` team index.
- Five states verified by forcing each: War Room skeleton, empty (no `grid.sqlite`, health 503),
  error with Retry (corrupt database), stale banner (data repo newer than the build),
  populated.
- Keyboard: ⌘/Ctrl K, Enter, Backspace, 1–5, Esc. An ordered action queue means 20 Enters
  typed without waiting save exactly 20 steps. Undo toast; delete with a confirm dialog.
- Overflow scan: no horizontal overflow on any page at 390, 768, 1280 or 1440 px; phones get
  a read-only War Room summary.

## Phase 4: Completeness Audit

See [AUDIT_COMPLETENESS.md](AUDIT_COMPLETENESS.md).

| Command | Result |
| --- | --- |
| Fake-code scan | Clean |
| `make audit` (6 seeds, 18 teams) | Scout numbers and a Burn List row match plain SQL |
| `make verify SERIES=2953533` | All 5 games of C9's longest 2026 series match the raw feed |
| `make e2e` | 7 passed, three runs in a row (adds replay fidelity: 100 of 100 actions) |
| `make check` | exit 0, zero warnings (18 pytest, 33 Vitest) |

One bug fixed: first picks were counted only at seq 7; drafts with a dropped action shift it
(DEBUG_LOG #13).

## Phase 5: Database Schema & Integrity

See [SCHEMA.md](SCHEMA.md).

| Command | Result |
| --- | --- |
| `make ingest` (cold vs cached) | Identical `checksum_*` for all 8 grid tables; new CHECKs and 15 indexes accept the real data |
| `make migrate-check` | up → seed → down → up keeps every row, schema identical; down to empty and back; control shows plain Drizzle `migrate()` would delete 81 of 81 actions |
| Upgrade of a real Phase 1–4 `app.sqlite` | 1 scenario, 2 games, 27 actions kept; migrations 1 → 2 |
| `make drift-check` | OK; fails when `schema.ts` changes without a migration |
| `make schema-check` | OK: 9 + 3 tables match SCHEMA.md |
| `make e2e` | 9 passed, three runs in a row (adds repeat-pick 409 and cursor paging) |
| `make seed` | Two real replays + one Bo5 in progress; re-running replaces them |

Bug fixed before it shipped: the constraint migration would have wiped saved scenarios
(DEBUG_LOG #14).

## Phase 6: Security, Data License & Abuse

See [SECURITY_FINDINGS.md](SECURITY_FINDINGS.md): 16 findings, every high fixed or verified
absent.

| Check | Result |
| --- | --- |
| `burn guard` (paths + contents) / `--history` | Clean; pre-commit hook blocks real `.zst` and `.sqlite` commits (pytest) |
| `make build-scan` | No GRID data in `.next` (203 needles); a planted leak is caught |
| Reachability | 127.0.0.1 answers; the network address refuses |
| `e2e/security.spec.ts` | Foreign Host 421; cross-site 403; `text/plain`/form 415; 413 over 16 KB; strict schemas; headers; zero CSP violations in the War Room |
| `npm audit` / `pip-audit` | 0 / no known vulnerabilities |
| `make e2e` | 15 passed, three runs in a row |
| `make check` | exit 0, zero warnings (22 pytest, 33 Vitest, build-scan, DB checks, guard with history) |

## Phase 7: Testing, Errors & Observability

**Added**

- Integration tests on a real temp SQLite file, migrated with the real migrations (no mocked
  SQL): `scenarios.test.ts` (create, stale-step 409, unknown champion, hard Fearless in the
  write path, undo across games, winner rules, delete cascade, replay import and rejection,
  cursor paging) and `migrations.test.ts` (up, idempotent, down/up keeps rows, missing down
  file, a broken foreign key fails loudly).
- `burn` CLI tests through Typer's `CliRunner`: every command's output and exit code
  (missing data 2, unknown team 1, a Fearless violation 1, path-like series id 2), plus edge
  fixtures for a blank champion name and an invalid (`valid: false`) series.
- E2E failure paths: a second server with an empty data dir (`e2e/nodata.spec.ts`), and a
  click on a Fearless-locked champion that writes nothing and shows the reason.
- Error boundary on each War Room panel (Draft board, Champions, Burn List, Pool Pressure,
  Scout, Our pools): one failing panel shows Retry, the rest keeps working.
- Structured logs: the web server writes JSON lines with an `x-request-id` (set or validated by
  `proxy.ts`, echoed in the response) and redacts secret-looking keys. Business events:
  `scenario_created`, `action_locked`, `action_undone`, `game_won`, `game_advanced`,
  `scenario_deleted`, `replay_loaded`, `sheet_viewed`, plus `request_denied`,
  `request_refused`, `unhandled`. The CLI appends `ingest_*`, `series_failed`,
  `doctor_finished`, `guard_finished`, `verify_finished` and `icons_finished` to
  `.data/logs/burn.jsonl` with a per-run `run_id`.
- `/api/live` (liveness) beside `/api/health` (readiness); `make coverage`.

| Check | Result |
| --- | --- |
| `make check` | exit 0, zero warnings (26 pytest, 45 Vitest, build, typecheck, lint, DB checks, guard) |
| `make e2e` | 18 passed, three runs in a row (two projects: `app` and `no-data`) |
| `make coverage` | Domain branches 82.5% (gate 80%), lines 95.4%; `scenarios.ts` 100% lines, `migrations.ts` 100% lines; pipeline 85% with branches (gate 80%) |
| Empty-catch scan | None; the one deliberate swallow (run log write) is commented |

One bug fixed: DEBUG_LOG #16 (liveness vs readiness).

## Phase 8: Launch Gate

See [MVP_LAUNCH_AUDIT.md](MVP_LAUNCH_AUDIT.md). Verdict: **NO-GO to submit today, GO on the
software**: zero code P0s; JetBrains use, a public repo and the video are open.

**Added**

- `make demo` (seeds if empty, prints the War Room link, checks the port), clean SIGTERM/SIGINT
  shutdown (checkpoint + close, `shutdown` log), `make backup`, `make restore FILE=`,
  `make db-down`, `make screenshots` (into git-ignored `.data/screenshots/`).
- Pinned runtimes: `.nvmrc` (Node 22), `.python-version` (3.13), `engines` `>=22.12 <25`.
- MIT `LICENSE` (code only; the data and Riot artwork are excluded).
- Docs: [METHODOLOGY.md](METHODOLOGY.md), [TOOLS.md](TOOLS.md) (honest: JetBrains use not yet
  recorded), `.junie/guidelines.md`, [VIDEO_PLAN.md](VIDEO_PLAN.md) (2:45 shot list),
  [SUBMISSION.md](SUBMISSION.md) (Devpost draft; TEAM sections to write), README run, backup
  and rollback sections.

| Check | Result |
| --- | --- |
| Fresh clone → working War Room | about 75 s (setup 29 s, ingest 28 s cold, build 16 s, ready 0.55 s); all pages 200; tree clean |
| Backup / restore / rollback | 190 → 0 → 190 actions; down + up keeps 190 |
| SIGTERM | exit 143 in under 2 s; no WAL files left |
| `make check` / `make e2e` | exit 0 / 18 passed, three runs in a row |

One bug fixed: DEBUG_LOG #17 (busy port).

## Full audit and fixes (Dec 5, 2026)

[FULL_AUDIT.md](FULL_AUDIT.md) found no high-severity issues; all ten findings are fixed:
the Burn List model (DEBUG_LOG #18), undo version guard (#19), host allowlist (#20), real 404s
and a styled not-found page (#21), board heading (#22), standalone `make drift-check`,
`migrate-check`, `schema-check` and `build-scan`, a 4.4× faster scout query (same rows for
all 45 teams), and `.env.example` entries for `BURN_APP_DB` and `BASE_URL`.

| Check | Result |
| --- | --- |
| `make check` | exit 0, zero warnings (54 Vitest, 26 pytest) |
| `make e2e` | 20 passed, three runs in a row |
| `make audit` | OK: Burn top row recomputed from SQL pools; expected games 3.125 = closed form |
| `make coverage` | Domain branches 84.1% (gate 80%) |
| axe (9 pages × light/dark × 1440/390 px) | No violations |

## Public pages, benchmarks and synthetic data (Dec 28, 2026)

- README rewritten; GitHub Pages site in `docs/` with a playable demo; AI-generated banner.
- `burn synth` and `make try`: the whole app without GRID data, labelled on every page.
- `make bench`, `make backtest`, `make site`, `make docs-screenshots`; results in
  [BENCHMARKS.md](BENCHMARKS.md).
- Plain MIT `LICENSE` plus `NOTICE.md`, so GitHub detects the license (DEBUG_LOG #25).

| Check | Result |
| --- | --- |
| `make check` | exit 0 (31 pytest, 54 Vitest) |
| `make e2e` | 20 passed |
| `make audit`, `make replay-check` | OK, 0 Fearless violations |
| Site | Demo plays a full Bo5; axe clean at 1440 and 390 px; no failed requests or console errors |
| `make docs-screenshots` on real data | Refuses, as intended |

## Open issues

- The Burn List still suggests champions for a player who has already picked this game.
- Comfort loses to a role-meta baseline at predicting picks (51.5% against 55.9% in the top 3); a
  blend reaches 57.4% and isn't built.

- Pool Pressure and the Burn List use each team's *current* roster (latest game), also when
  replaying an older series.
- JetBrains tool use not yet recorded (P0-1 in MVP_LAUNCH_AUDIT.md); `.junie/guidelines.md`
  is ready for Junie.

## Next action

Team: build one user-facing change in WebStorm/PyCharm with Junie and record it in TOOLS.md
(P0-1), make the repo public after `make guard` and turn on Pages from `main` `/docs` (P0-2), record and upload the video from
VIDEO_PLAN.md (P0-3), then fill in the TEAM sections of SUBMISSION.md and submit by Jan 11.
