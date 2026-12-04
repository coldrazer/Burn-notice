# Burn Notice: guidelines for Junie

Burn Notice is a local Fearless draft war room for League of Legends coaches. Read
`ARCHITECTURE.md` and `PROGRESS.md` before changing anything.

## Never commit the data

The GRID match data is licensed for the hackathon only. Never add `*.zst`, `*.jsonl`,
`*.sqlite`, `.data/`, CSV copies or anything built from the data. The data repo lives next to
this one (`STL_DATA_DIR`, default `../stl-hackathon-2026-grid-starter`). Stage files by name,
not with `git add -A`; the pre-commit hook (`burn guard`) blocks data by path and content.

## Layout

- `pipeline/`: Python 3.13 + uv. `burn` CLI: ingest, doctor, scout, guard, verify, icons.
- `web/src/domain/`: the rules engine and scoring. Plain TypeScript, no I/O, no framework
  imports. `fearless.ts` is the single source of truth for draft order and Fearless locks.
- `web/src/server/`: SQLite access (`grid.sqlite` read-only, `app.sqlite` via migrations).
- `web/src/app/`, `web/src/components/`: Next.js 16 App Router UI and API routes.

## Rules

- Draft order follows the first-pick team, not blue side. Bans never lock; picks do.
- Validate every request body with Zod (strict schemas). Every API route logs a business event
  and passes errors through `errorResponse(error, request)`.
- Next 16: every page loader and GET route calls `await io()` before reading SQLite, inside
  `<Suspense>`. Don't use `useCallback`/`useMemo` workarounds; the React Compiler lint is on.
- Schema changes need a Drizzle migration plus a hand-written `drizzle/down/*.down.sql`, and
  an update to `SCHEMA.md`.
- No TODOs, mocks or placeholder data in app code.

## Before you finish

```bash
make check     # must exit 0 with zero warnings
make e2e       # PW_CHROME_PATH=/usr/bin/google-chrome on Linux
```

Then update `PROGRESS.md` (what changed, commands and results, next action).
