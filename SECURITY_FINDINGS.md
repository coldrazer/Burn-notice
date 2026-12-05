# Security findings (Phase 6)

Reviewed Dec 3, 2026. Burn Notice is a single-user app that runs on the coach's own machine,
with no accounts and no secrets. Its two real risks are leaking the licensed GRID data and
other websites in the same browser driving the local server. Every high finding is fixed;
nothing high is open.

| # | Finding | Severity | Status | Fix and proof |
| --- | --- | --- | --- | --- |
| 1 | Licensed data could be committed under an innocent name (e.g. a database copied to `notes.txt`) | High | Fixed | `burn guard` sniffs staged and tracked files for zstd and SQLite headers and GRID feed JSON, not just paths. Test: `test_guard_sniffs_renamed_data`, `test_guard_blocks_staged_data_and_scans_history` |
| 2 | Nothing stopped a data commit before it happened | High | Fixed | `burn guard --install-hook` (run by `make setup` / `make hooks`) installs a pre-commit hook. Test: `test_pre_commit_hook_blocks_zst_and_sqlite` makes real commits of a `.zst` and a `.sqlite` and both are refused |
| 3 | Data committed then deleted stays in history | High | Fixed | `burn guard --history` scans every path ever committed on every branch; runs in `make check` and `make guard`. This repo: clean |
| 4 | CSRF: any website could POST `text/plain` to `127.0.0.1` without a CORS preflight and create, change or delete scenarios | High | Fixed | `web/src/proxy.ts`: writes must be same-origin (`Origin`, `Sec-Fetch-Site`) and bodies must be `application/json`. E2E `security.spec.ts`: cross-site Origin 403, `Sec-Fetch-Site: cross-site` 403, `text/plain` and form posts 415, nothing written |
| 5 | DNS rebinding: an attacker hostname resolving to 127.0.0.1 could read and write through the browser | High | Fixed | The proxy answers only `Host` values naming this machine (`127.0.0.1`, `localhost`, `::1`). E2E: foreign Host → 421 |
| 6 | Data baked into the build output | High | Verified absent | Pages read `grid.sqlite` at request time (`await io()`); `.data` paths carry `turbopackIgnore`. `make build-scan` searches all of `.next` for feed field names and 200+ real ids and names from the data: none. A planted leak is caught |
| 7 | Server reachable from other machines | High | Verified absent | `dev`, `start` and `demo` bind `127.0.0.1`. Probe: 200 on 127.0.0.1, connection refused on the machine's network address |
| 8 | Unbounded request bodies and loose schemas | Medium | Fixed | Bodies capped at 16 KB (413); every Zod schema is `.strict()` (unknown fields → 400); names ≤ 80 chars, `best_of` 1/3/5, `seq` 1–20, ids pattern-checked; the cursor is regex-validated. CLI: `scout` team ≤ 80 chars, `verify` digits only, `--jobs` 1–64. E2E: 413, extra field 400, 81-char name 400, `bestOf: 7` 400, SQL-shaped cursor 400 |
| 9 | 500 responses echoed internal errors (`/api/health` returned the raw exception) | Medium | Fixed | Clients get a generic message; details go to the server log as JSON. E2E checks error bodies carry no stack traces or SQLite messages |
| 10 | No security headers | Medium | Fixed | CSP (`default-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'`, `form-action 'self'`, no third-party origins, no `unsafe-eval` in production), `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: no-referrer`, COOP/CORP same-origin, Permissions-Policy. E2E asserts each, and that the War Room runs with zero CSP violations |
| 11 | CSP allows inline scripts (`'unsafe-inline'`) | Low | Accepted | Next.js partial prerendering (Cache Components) can't use nonces, and its bootstrap scripts are inline. Mitigated: no user HTML is ever rendered (React escapes all text), there are no third-party scripts, and every other source is `'self'` |
| 12 | `npm audit`: esbuild ≤ 0.24.2 dev-server advisory (GHSA-67mh-4wv8-2f99) via `drizzle-kit` → `@esbuild-kit/core-utils` | Moderate (dev only) | Fixed | `overrides` pins that nested esbuild to `^0.25.12`; `npm audit` 0 vulnerabilities, drizzle-kit still works (`make drift-check`). `make setup` runs `npm audit --omit=dev`. Python: `pip-audit` finds no known vulnerabilities |
| 13 | SQL injection | — | Verified absent | Every value is a bound parameter. The only interpolated SQL fragments are constant table names (`ingest.py` checksums and counts), lists of `?` placeholders (`gridQueries.ts`, `scout.py`) and fixed condition strings (`seriesList`) |
| 14 | Path traversal on `/api/icons/[id]` | — | Verified absent | The id must match a UUID pattern and be listed in the icon index before any file is read. E2E: `..%2F..%2Fgrid.sqlite` → 404 |
| 15 | Outbound calls at runtime | — | Verified absent | The app makes none; only `burn icons` calls Riot Data Dragon (fixed host, 10 s timeout, 2 retries) |
| 16 | Secrets | — | None needed | `.env` holds only `STL_DATA_DIR`, `BURN_DATA_DIR`, `OUR_TEAM_ID`; `.env*` is git-ignored except `.env.example` |
| 17 | Host allowlist accepted `Host: [::1]<anything>` (full audit, Dec 5) | Low | Fixed | Not reachable from a browser (not a valid URL host), so no rebinding path; the whole header is now matched (`isLocalHost`, `proxy.test.ts`) |
| 18 | Stale or concurrent undo removed actions the client never saw | Low | Fixed | Undo carries the expected game state; mismatch → 409, nothing changes (DEBUG_LOG #19) |

**Not applicable:** sign-in rate limits, sessions, cookies and HSTS. There are no accounts,
and the app is served over plain HTTP on loopback only.

**Found while hardening (not a security issue, but data loss):** reloading the War Room while
picks were still saving dropped the unsaved ones. The War Room now shows "Saving… / All
saved" and the browser warns before leaving while saves are queued (DEBUG_LOG #15).
