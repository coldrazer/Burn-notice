# Schema

Two SQLite databases, both in `.data/` and never committed. `make schema-check` verifies
that every table and column below exists in the live databases, and nothing is missing.

- **grid.sqlite**: match data. Rebuilt from scratch by `burn ingest` into a temp file and
  renamed into place in one step. Opened read-only by the web app. Defined in
  `pipeline/src/burn/schema.py`.
- **app.sqlite**: the coach's scenarios. Changed only by Drizzle migrations
  (`web/drizzle/`), each with a hand-written reverse in `web/drizzle/down/`. Defined in
  `web/src/server/schema.ts`.

```mermaid
erDiagram
  series ||--o{ game : has
  team ||--o{ game : "blue / red / first pick / winner"
  game ||--o{ draft_action : "20 per game"
  champion ||--o{ draft_action : drafted
  game ||--o{ player_game : "10 per game"
  player ||--o{ player_game : played
  champion ||--o{ player_game : on
  player ||--o{ player_pool : "per champion"
  team ||--o{ player : "latest team"

  scenario ||--o{ scenario_game : "1-5 games"
  scenario_game ||--o{ scenario_action : "up to 20"
  scenario ||--o{ scenario_action : owns
```

`scenario.our_team_id` / `opp_team_id` and `scenario_action.champion_id` refer to ids in
grid.sqlite. They are separate files, so these are checked by the server (unknown champion
→ 409) rather than by foreign keys.

## grid.sqlite

### build_info

| Column | Type | Notes |
| --- | --- | --- |
| key | TEXT PK | `built_at`, `data_as_of`, `source_commit`, `schema_version`, `synthetic` (1 for `burn synth` data), `count_*`, `checksum_*`, … |
| value | TEXT | |

### team

| Column | Type | Notes |
| --- | --- | --- |
| id | TEXT PK | GRID team id |
| name | TEXT | current name |
| other_names | TEXT | earlier names, `;`-separated |

### player

| Column | Type | Notes |
| --- | --- | --- |
| id | TEXT PK | GRID player id |
| name | TEXT | |
| latest_team_id | TEXT FK team | team of their most recent game |
| role | TEXT | majority of the per-game roles inferred from champions |

### champion

| Column | Type | Notes |
| --- | --- | --- |
| id | TEXT PK | GRID character id |
| name | TEXT | |
| icon_key | TEXT | reserved; icons are matched by name in `.data/icons/index.json` |

### series

| Column | Type | Notes |
| --- | --- | --- |
| id | TEXT PK | GRID series id |
| event | TEXT | e.g. `LCS - Split 2 2026` |
| stage | TEXT | |
| scheduled_start | TEXT | UTC ISO |
| best_of | INTEGER | CHECK 1–7 |
| valid | INTEGER | GRID's validity flag, CHECK 0/1 |
| team1_id | TEXT FK team | |
| team2_id | TEXT FK team | |

### game

| Column | Type | Notes |
| --- | --- | --- |
| id | TEXT PK | GRID game id |
| series_id | TEXT FK series | UNIQUE with game_number |
| game_number | INTEGER | CHECK 1–7 |
| patch | TEXT | CHECK length ≤ 16 |
| started_at | TEXT | UTC ISO |
| finished | INTEGER | CHECK 0/1 |
| blue_team_id | TEXT FK team | CHECK ≠ red_team_id |
| red_team_id | TEXT FK team | |
| first_pick_team_id | TEXT FK team | team of the earliest pick; CHECK one of blue/red |
| winner_team_id | TEXT FK team | CHECK one of blue/red |

### draft_action

| Column | Type | Notes |
| --- | --- | --- |
| game_id | TEXT FK game | PK with seq |
| seq | INTEGER | CHECK 1–20 |
| kind | TEXT | CHECK `ban` / `pick` |
| team_id | TEXT FK team | drafter |
| champion_id | TEXT FK champion | |

### player_game

| Column | Type | Notes |
| --- | --- | --- |
| game_id | TEXT FK game | PK with player_id |
| player_id | TEXT FK player | |
| team_id | TEXT FK team | |
| role | TEXT | CHECK top/jungle/mid/bot/support/sub |
| champion_id | TEXT FK champion | NULL when GRID didn't record it |
| won | INTEGER | CHECK 0/1 |

### player_pool

| Column | Type | Notes |
| --- | --- | --- |
| player_id | TEXT FK player | PK with champion_id |
| champion_id | TEXT FK champion | |
| games | INTEGER | CHECK > 0 (finished games) |
| wins | INTEGER | CHECK 0..games |
| last_played | TEXT | UTC ISO |

**Indexes:** `game(series_id, game_number)`, `game(blue_team_id, started_at)`,
`game(red_team_id, started_at)`, `game(patch)`, `game(started_at)`,
`series(scheduled_start, id)`, `series(team1_id, scheduled_start)`,
`series(team2_id, scheduled_start)`, `draft_action(team_id, kind, champion_id)`,
`draft_action(champion_id)`, `player_game(player_id, champion_id)`,
`player_game(team_id, game_id)`, `player_game(champion_id)`,
`player_pool(player_id, games DESC, wins DESC)`, `player(latest_team_id)`.

**Integrity:** `PRAGMA foreign_key_check` must be empty before the file is moved into place.
Two ingests of the same data give identical `checksum_*` values for all eight tables.

## app.sqlite

### scenario

| Column | Type | Notes |
| --- | --- | --- |
| id | TEXT PK | UUID |
| name | TEXT | CHECK length 1–200 (API allows 80) |
| our_team_id | TEXT | CHECK ≠ opp_team_id |
| opp_team_id | TEXT | |
| best_of | INTEGER | CHECK 1, 3, 5 |
| fearless_mode | TEXT | CHECK `hard` / `off` |
| source_series_id | TEXT | GRID series for replays |
| created_at | TEXT | UTC ISO |
| updated_at | TEXT | UTC ISO; index `(updated_at, id)` drives the list cursor |

### scenario_game

| Column | Type | Notes |
| --- | --- | --- |
| id | INTEGER PK | autoincrement |
| scenario_id | TEXT FK scenario | ON DELETE CASCADE; UNIQUE with game_number |
| game_number | INTEGER | CHECK 1–5 |
| our_side | TEXT | CHECK `blue` / `red` |
| first_pick | TEXT | CHECK `us` / `them` |
| winner | TEXT | CHECK NULL / `us` / `them` |

### scenario_action

| Column | Type | Notes |
| --- | --- | --- |
| id | INTEGER PK | autoincrement |
| scenario_id | TEXT FK scenario | ON DELETE CASCADE; index `(scenario_id, seq)` |
| scenario_game_id | INTEGER FK scenario_game | ON DELETE CASCADE; UNIQUE with seq |
| seq | INTEGER | CHECK 1–20 |
| kind | TEXT | CHECK `ban` / `pick` |
| team | TEXT | CHECK `us` / `them` |
| champion_id | TEXT | GRID character id, checked by the server |

**Deletes** are hard and cascade (scenario → games → actions). Nothing else refers to a
scenario, and the UI confirms before deleting, naming what is lost.

**Writes** happen in one transaction each. The server re-runs the Fearless engine inside it,
so a champion already picked in the series returns 409 and writes nothing. A lock carries
the step it expects to fill; a stale or doubled click returns 409.

**Migrations** run with foreign keys OFF, then `PRAGMA foreign_key_check`, then ON again:
adding CHECKs rebuilds tables, and dropping `scenario` with foreign keys ON would
cascade-delete every game and action. `make migrate-check` proves up → down → up keeps every
row on seeded data.

## List queries

Every list has a limit. Scenarios and the replay list page with a stable cursor
(`updated_at|id`, `scheduled_start|id`). Teams and champions are capped at 1,000 (the data
has about 45 and 170). The rest are bounded by construction: one team's games, ten players'
games, one series.
