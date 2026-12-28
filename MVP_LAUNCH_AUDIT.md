# MVP Launch Audit

Date: Dec 4, 2026. Commit: see `git log`. Deadline: Jan 12, 2027, 11:00 AM PST (target Jan 11).

Burn Notice is a local, single-user app: there is no hosted deployment (the GRID license
doesn't allow serving the data), so "production" means `make demo` on a judge's or coach's
laptop from a fresh clone.

## Verified on the production build

| Check | Result |
| --- | --- |
| Fresh clone (empty folder, data repo beside it) | `make setup` 29 s · `make ingest` 28 s (745/745 series, cold) · `make build` 16 s · server ready in 0.55 s; about 75 s in all |
| Pages on the fresh clone | `/scenarios`, `/war-room/<seeded>`, `/scout`, `/replay`, `/sheet/<seeded>`, `/api/live`: all 200, under 0.2 s |
| Working tree after setup, ingest, seed, run | `git status` clean: nothing generated outside `.data/` and ignored build dirs |
| `make demo` | Seeds if empty, prints the War Room link; refuses with a clear message if port 3000 is taken |
| Graceful stop | SIGTERM/SIGINT: exits 143/130 in under 2 s, logs `shutdown`, checkpoints and closes `app.sqlite` (no `-wal`/`-shm` left behind) |
| Probes | `/api/live` 200 while running; `/api/health` 200 with build info, 503 `no_data` before ingest |
| Headers, CSRF, DNS rebinding, body caps, CSP | `e2e/security.spec.ts` runs against `next start` (the production server): all pass |
| Backup → delete → restore | 190 actions → 0 → 190; restore saves the current database first and rejects a missing or corrupt file |
| Rollback | `make db-down` then migrate up: 190 actions kept, 2 migrations re-applied |
| `make check` | exit 0, zero warnings |
| `make e2e` | 18 passed, three runs in a row |
| `npm audit --omit=dev` | 0 vulnerabilities |
| `burn guard --history` | clean: no licensed data in the tree or in git history |

## P0: blocks the submission

None of these is a code defect. Each is a hackathon requirement that only the team can meet.

| # | Finding | Where | What to do |
| --- | --- | --- | --- |
| P0-1 | **JetBrains tool use isn't recorded.** Stage One is pass/fail on it, and bug fixes or docs don't count | [TOOLS.md](TOOLS.md) | Build one user-facing change in WebStorm/PyCharm with Junie (candidates in TOOLS.md), commit `.idea/` and `.junie/`, and describe it in TOOLS.md and the Devpost text. Don't claim use that didn't happen |
| P0-2 | **The repo is private.** The rules require a public repo with an open-source license visible in the About section | GitHub settings | Run `make guard` (history included), then make `coldrazer/Burn-notice` public and check that GitHub shows "MIT license" in About. Then turn on the site: Settings → Pages → Deploy from a branch → `main`, folder `/docs` |
| P0-3 | **No demo video yet.** It has to be under 3 minutes and public on YouTube | [VIDEO_PLAN.md](VIDEO_PLAN.md) | Record from the plan (it reserves a slot for the JetBrains segment), upload as Public, paste the link into Devpost |

## P1: fix in the first week (before submitting if possible)

| # | Finding | Where |
| --- | --- | --- |
| P1-1 | Riot assets: champion icons and names appear in the app, screenshots and video. The rules ask for original artwork and presentation; Riot's fan-content terms allow Data Dragon assets with the notice. The footer carries the notice; put it in the video description too. `make icons` is opt-in, and without it the app shows monogram tiles | `web/src/app/layout.tsx:52`, `web/src/components/ChampIcon.tsx:3` |
| P1-2 | Once the repo is public, the docs and tests hold small excerpts of the data: aggregate counts, a few team and player names, one series id, one champion id. The license allows small excerpts to demonstrate the project; review them before making the repo public | `PROGRESS.md:38`, `PROGRESS.md:74`, `web/e2e/loop.spec.ts:73`, `Makefile:103` |
| P1-3 | Screenshots of real data are in `.data/screenshots/` (git-ignored) for the Devpost gallery only. Don't move them into the repo | `make screenshots` |
| P1-4 | `LICENSE` names "coldrazer" as copyright holder; change it if you want your legal name | `LICENSE:3` |
| P1-5 | Unknown scenario ids render the not-found message with HTTP 200 (streamed inside Suspense) | `web/src/app/war-room/[id]/page.tsx:16`, `:23` |
| P1-6 | The Burn List and Pool Pressure use each team's current roster, also when replaying an older series | `web/src/server/gridQueries.ts:94` |

## P2: later

| # | Finding |
| --- | --- |
| P2-1 | Phones get a read-only War Room summary; drafting needs a laptop or tablet |
| P2-2 | Soft-Fearless mode (only your own picks lock) isn't supported |
| P2-3 | Think time per pick isn't in the data, so it isn't analysed |
| P2-4 | The GRID data license ends with the hackathon: after judging, the app must not be used with that data |

## Verdict

**NO-GO to submit today; GO on the software.** The app passes every launch check on a fresh
clone, with zero code P0s. Three submission requirements stay open, and only the team can
close them: real JetBrains tool use (P0-1), a public repo (P0-2) and the video (P0-3).
