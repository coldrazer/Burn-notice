/**
 * Read-only queries against .data/grid.sqlite (built by `burn ingest`).
 * Plain functions over a better-sqlite3 handle so scripts and tests can use them too.
 */

import type { Database } from "better-sqlite3";
import type { Side } from "@/domain/fearless";
import type { ScoutAction, ScoutGame } from "@/domain/scout";
import type { PlayerGameRow } from "@/domain/scoring";

export const ROLE_ORDER = ["top", "jungle", "mid", "bot", "support"] as const;
/** Hard caps: the data has ~45 teams and ~170 champions; these only stop a runaway query. */
export const MAX_TEAMS = 1000;
export const MAX_CHAMPIONS = 1000;
export const MAX_SERIES_PAGE = 100;

export interface Champion {
  id: string;
  name: string;
}

export interface TeamSummary {
  id: string;
  name: string;
  games: number;
  lastPlayed: string;
}

export interface RosterPlayer {
  playerId: string;
  name: string;
  role: string;
}

export interface SeriesListItem {
  id: string;
  event: string;
  stage: string;
  scheduledStart: string;
  bestOf: number;
  valid: boolean;
  team1: string;
  team2: string;
  team1Id: string | null;
  team2Id: string | null;
  games: number;
  completeDrafts: number;
}

export interface ReplayGame {
  gameNumber: number;
  blueTeamId: string;
  redTeamId: string;
  firstPickTeamId: string | null;
  winnerTeamId: string | null;
  actions: { seq: number; kind: "ban" | "pick"; teamId: string; championId: string }[];
}

export interface ReplaySeries {
  id: string;
  event: string;
  stage: string;
  bestOf: number;
  team1Id: string | null;
  team2Id: string | null;
  games: ReplayGame[];
}

export function buildInfo(db: Database): Record<string, string> {
  const rows = db.prepare("SELECT key, value FROM build_info").all() as { key: string; value: string }[];
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

export function champions(db: Database): Champion[] {
  return db.prepare("SELECT id, name FROM champion ORDER BY name COLLATE NOCASE LIMIT ?").all(MAX_CHAMPIONS) as Champion[];
}

export function teams(db: Database): TeamSummary[] {
  return db
    .prepare(
      `SELECT t.id, t.name, COUNT(g.id) AS games, MAX(g.started_at) AS lastPlayed
       FROM team t JOIN game g ON t.id IN (g.blue_team_id, g.red_team_id)
       WHERE g.finished = 1
       GROUP BY t.id ORDER BY lastPlayed DESC LIMIT ?`,
    )
    .all(MAX_TEAMS) as TeamSummary[];
}

export function team(db: Database, id: string): { id: string; name: string } | null {
  return (db.prepare("SELECT id, name FROM team WHERE id = ?").get(id) as { id: string; name: string } | undefined) ?? null;
}

/** Players in the team's most recent finished game, top to support. */
export function currentRoster(db: Database, teamId: string): RosterPlayer[] {
  const latest = db
    .prepare(
      `SELECT g.id FROM game g WHERE g.finished = 1 AND ? IN (g.blue_team_id, g.red_team_id)
       ORDER BY g.started_at DESC LIMIT 1`,
    )
    .get(teamId) as { id: string } | undefined;
  if (!latest) return [];
  const rows = db
    .prepare(
      `SELECT pg.player_id AS playerId, p.name AS name, COALESCE(p.role, pg.role) AS role
       FROM player_game pg JOIN player p ON p.id = pg.player_id
       WHERE pg.game_id = ? AND pg.team_id = ?`,
    )
    .all(latest.id, teamId) as RosterPlayer[];
  const rank = (role: string) => {
    const i = (ROLE_ORDER as readonly string[]).indexOf(role);
    return i === -1 ? ROLE_ORDER.length : i;
  };
  return rows.sort((a, b) => rank(a.role) - rank(b.role) || a.name.localeCompare(b.name));
}

export function playerGameRows(db: Database, playerIds: readonly string[]): PlayerGameRow[] {
  if (playerIds.length === 0) return [];
  const marks = playerIds.map(() => "?").join(",");
  const rows = db
    .prepare(
      `SELECT pg.player_id AS playerId, pg.champion_id AS championId, pg.won AS won,
              g.started_at AS playedAt
       FROM player_game pg JOIN game g ON g.id = pg.game_id
       WHERE g.finished = 1 AND pg.champion_id IS NOT NULL AND g.started_at IS NOT NULL
         AND pg.player_id IN (${marks})`,
    )
    .all(...playerIds) as { playerId: string; championId: string; won: number; playedAt: string }[];
  return rows.map((r) => ({ ...r, won: r.won === 1 }));
}

export function scoutData(db: Database, teamId: string): { games: ScoutGame[]; actions: ScoutAction[] } {
  const gameRows = db
    .prepare(
      `SELECT g.id AS gameId, g.series_id AS seriesId, g.game_number AS gameNumber,
              COALESCE(g.started_at, s.scheduled_start) AS startedAt, s.event AS event, g.patch AS patch,
              CASE WHEN g.blue_team_id = @team THEN 'blue' ELSE 'red' END AS side,
              (g.first_pick_team_id = @team) AS hadFirstPick,
              (g.winner_team_id = @team) AS won
       FROM game g JOIN series s ON s.id = g.series_id
       WHERE g.finished = 1 AND @team IN (g.blue_team_id, g.red_team_id)`,
    )
    .all({ team: teamId }) as (Omit<ScoutGame, "hadFirstPick" | "won" | "side"> & {
    side: Side;
    hadFirstPick: number;
    won: number;
  })[];
  const actionRows = db
    .prepare(
      // Start from the team's games (idx_game_blue / idx_game_red), then each game's actions
      // by primary key: "@team IN (blue, red)" would scan every draft action instead.
      `WITH team_games AS (
         SELECT id FROM game WHERE blue_team_id = @team AND finished = 1
         UNION ALL
         SELECT id FROM game WHERE red_team_id = @team AND finished = 1
       )
       SELECT d.game_id AS gameId, d.seq AS seq, d.kind AS kind, (d.team_id = @team) AS byTeam,
              d.champion_id AS championId
       FROM team_games tg JOIN draft_action d ON d.game_id = tg.id
       ORDER BY d.game_id, d.seq`,
    )
    .all({ team: teamId }) as (Omit<ScoutAction, "byTeam"> & { byTeam: number })[];
  return {
    games: gameRows.map((g) => ({ ...g, hadFirstPick: g.hadFirstPick === 1, won: g.won === 1 })),
    actions: actionRows.map((a) => ({ ...a, byTeam: a.byTeam === 1 })),
  };
}

/** Newest first. Cursor = "scheduledStart|seriesId" of the last row of the previous page. */
export function seriesList(
  db: Database,
  opts: { teamId?: string; limit: number; cursor?: string | null },
): { items: SeriesListItem[]; nextCursor: string | null } {
  const limit = Math.min(Math.max(1, opts.limit), MAX_SERIES_PAGE);
  const [afterStart, afterId] = (opts.cursor ?? "").split("|");
  const conditions = [opts.teamId ? "@team IN (s.team1_id, s.team2_id)" : "1 = 1"];
  if (afterStart && afterId) {
    conditions.push("(s.scheduled_start < @afterStart OR (s.scheduled_start = @afterStart AND s.id < @afterId))");
  }
  const rows = db
    .prepare(
      `SELECT s.id, s.event, s.stage, s.scheduled_start AS scheduledStart, s.best_of AS bestOf,
              s.valid, s.team1_id AS team1Id, s.team2_id AS team2Id,
              COALESCE(t1.name, '?') AS team1, COALESCE(t2.name, '?') AS team2,
              (SELECT COUNT(*) FROM game g WHERE g.series_id = s.id) AS games,
              (SELECT COUNT(*) FROM game g WHERE g.series_id = s.id
                 AND (SELECT COUNT(*) FROM draft_action d WHERE d.game_id = g.id) = 20) AS completeDrafts
       FROM series s
       LEFT JOIN team t1 ON t1.id = s.team1_id
       LEFT JOIN team t2 ON t2.id = s.team2_id
       WHERE ${conditions.join(" AND ")}
       ORDER BY s.scheduled_start DESC, s.id DESC
       LIMIT @limit`,
    )
    .all({ team: opts.teamId ?? null, afterStart: afterStart ?? null, afterId: afterId ?? null, limit: limit + 1 }) as (Omit<
    SeriesListItem,
    "valid"
  > & { valid: number })[];
  const items = rows.slice(0, limit).map((r) => ({ ...r, valid: r.valid === 1 }));
  const last = items.at(-1);
  return { items, nextCursor: rows.length > limit && last ? `${last.scheduledStart}|${last.id}` : null };
}

export function replaySeries(db: Database, seriesId: string): ReplaySeries | null {
  const s = db
    .prepare(
      `SELECT id, event, stage, best_of AS bestOf, team1_id AS team1Id, team2_id AS team2Id
       FROM series WHERE id = ?`,
    )
    .get(seriesId) as Omit<ReplaySeries, "games"> | undefined;
  if (!s) return null;
  const games = db
    .prepare(
      `SELECT id, game_number AS gameNumber, blue_team_id AS blueTeamId, red_team_id AS redTeamId,
              first_pick_team_id AS firstPickTeamId, winner_team_id AS winnerTeamId
       FROM game WHERE series_id = ? ORDER BY game_number`,
    )
    .all(seriesId) as (Omit<ReplayGame, "actions"> & { id: string })[];
  const actionStmt = db.prepare(
    `SELECT seq, kind, team_id AS teamId, champion_id AS championId
     FROM draft_action WHERE game_id = ? ORDER BY seq`,
  );
  return {
    ...s,
    games: games.map(({ id, ...g }) => ({ ...g, actions: actionStmt.all(id) as ReplayGame["actions"] })),
  };
}
