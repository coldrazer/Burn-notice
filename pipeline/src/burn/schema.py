"""grid.sqlite schema. Rebuilt from scratch on every ingest; the web app opens it read-only."""

SCHEMA_VERSION = "2"

SCHEMA = """
PRAGMA foreign_keys = ON;

CREATE TABLE build_info (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE team (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    other_names TEXT NOT NULL DEFAULT ''
);

CREATE TABLE player (
    id             TEXT PRIMARY KEY,
    name           TEXT NOT NULL,
    latest_team_id TEXT REFERENCES team(id),
    role           TEXT
);

CREATE TABLE champion (
    id       TEXT PRIMARY KEY,
    name     TEXT NOT NULL,
    icon_key TEXT
);

CREATE TABLE series (
    id              TEXT PRIMARY KEY,
    event           TEXT NOT NULL,
    stage           TEXT NOT NULL,
    scheduled_start TEXT NOT NULL,
    best_of         INTEGER NOT NULL CHECK (best_of BETWEEN 1 AND 7),
    valid           INTEGER NOT NULL CHECK (valid IN (0, 1)),
    team1_id        TEXT REFERENCES team(id),
    team2_id        TEXT REFERENCES team(id)
);

CREATE TABLE game (
    id                 TEXT PRIMARY KEY,
    series_id          TEXT NOT NULL REFERENCES series(id),
    game_number        INTEGER NOT NULL CHECK (game_number BETWEEN 1 AND 7),
    patch              TEXT,
    started_at         TEXT,
    finished           INTEGER NOT NULL CHECK (finished IN (0, 1)),
    blue_team_id       TEXT NOT NULL REFERENCES team(id),
    red_team_id        TEXT NOT NULL REFERENCES team(id),
    first_pick_team_id TEXT REFERENCES team(id),
    winner_team_id     TEXT REFERENCES team(id),
    UNIQUE (series_id, game_number),
    CHECK (blue_team_id <> red_team_id),
    CHECK (first_pick_team_id IS NULL OR first_pick_team_id IN (blue_team_id, red_team_id)),
    CHECK (winner_team_id IS NULL OR winner_team_id IN (blue_team_id, red_team_id)),
    CHECK (patch IS NULL OR length(patch) <= 16)
);

CREATE TABLE draft_action (
    game_id     TEXT NOT NULL REFERENCES game(id),
    seq         INTEGER NOT NULL CHECK (seq BETWEEN 1 AND 20),
    kind        TEXT NOT NULL CHECK (kind IN ('ban', 'pick')),
    team_id     TEXT NOT NULL REFERENCES team(id),
    champion_id TEXT NOT NULL REFERENCES champion(id),
    PRIMARY KEY (game_id, seq)
);

CREATE TABLE player_game (
    game_id     TEXT NOT NULL REFERENCES game(id),
    player_id   TEXT NOT NULL REFERENCES player(id),
    team_id     TEXT NOT NULL REFERENCES team(id),
    role        TEXT NOT NULL CHECK (role IN ('top', 'jungle', 'mid', 'bot', 'support', 'sub')),
    champion_id TEXT REFERENCES champion(id),
    won         INTEGER NOT NULL CHECK (won IN (0, 1)),
    PRIMARY KEY (game_id, player_id)
);

CREATE TABLE player_pool (
    player_id   TEXT NOT NULL REFERENCES player(id),
    champion_id TEXT NOT NULL REFERENCES champion(id),
    games       INTEGER NOT NULL CHECK (games > 0),
    wins        INTEGER NOT NULL CHECK (wins BETWEEN 0 AND games),
    last_played TEXT,
    PRIMARY KEY (player_id, champion_id)
);

-- Indexes for every lookup and sort the app and CLI make.
CREATE INDEX idx_game_series ON game(series_id, game_number);
CREATE INDEX idx_game_blue ON game(blue_team_id, started_at);
CREATE INDEX idx_game_red ON game(red_team_id, started_at);
CREATE INDEX idx_game_patch ON game(patch);
CREATE INDEX idx_game_started ON game(started_at);
CREATE INDEX idx_series_start ON series(scheduled_start, id);
CREATE INDEX idx_series_team1 ON series(team1_id, scheduled_start);
CREATE INDEX idx_series_team2 ON series(team2_id, scheduled_start);
CREATE INDEX idx_draft_team ON draft_action(team_id, kind, champion_id);
CREATE INDEX idx_draft_champion ON draft_action(champion_id);
CREATE INDEX idx_player_game_player ON player_game(player_id, champion_id);
CREATE INDEX idx_player_game_team ON player_game(team_id, game_id);
CREATE INDEX idx_player_game_champion ON player_game(champion_id);
CREATE INDEX idx_player_pool_rank ON player_pool(player_id, games DESC, wins DESC);
CREATE INDEX idx_player_team ON player(latest_team_id);
"""

# Tables whose content must be identical across two ingests of the same data.
CHECKSUM_TABLES = (
    "team",
    "player",
    "champion",
    "series",
    "game",
    "draft_action",
    "player_game",
    "player_pool",
)
