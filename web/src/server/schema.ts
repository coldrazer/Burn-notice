/**
 * app.sqlite: the coach's saved scenarios. Changed only through Drizzle migrations
 * (drizzle/*.sql), each with a hand-written reverse in drizzle/down/.
 *
 * Deletes are hard and cascade: deleting a scenario removes its games and actions. Nothing
 * else references a scenario, and the UI confirms before deleting.
 */

import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const scenario = sqliteTable(
  "scenario",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    ourTeamId: text("our_team_id").notNull(),
    oppTeamId: text("opp_team_id").notNull(),
    bestOf: integer("best_of").notNull(),
    fearlessMode: text("fearless_mode", { enum: ["hard", "off"] }).notNull(),
    sourceSeriesId: text("source_series_id"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    check("scenario_name_len", sql`length(${t.name}) BETWEEN 1 AND 200`),
    check("scenario_best_of", sql`${t.bestOf} IN (1, 3, 5)`),
    check("scenario_fearless", sql`${t.fearlessMode} IN ('hard', 'off')`),
    check("scenario_teams_differ", sql`${t.ourTeamId} <> ${t.oppTeamId}`),
    index("scenario_updated").on(t.updatedAt, t.id),
  ],
);

export const scenarioGame = sqliteTable(
  "scenario_game",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    scenarioId: text("scenario_id")
      .notNull()
      .references(() => scenario.id, { onDelete: "cascade" }),
    gameNumber: integer("game_number").notNull(),
    ourSide: text("our_side", { enum: ["blue", "red"] }).notNull(),
    firstPick: text("first_pick", { enum: ["us", "them"] }).notNull(),
    winner: text("winner", { enum: ["us", "them"] }),
  },
  (t) => [
    uniqueIndex("scenario_game_number").on(t.scenarioId, t.gameNumber),
    check("scenario_game_number_range", sql`${t.gameNumber} BETWEEN 1 AND 5`),
    check("scenario_game_side", sql`${t.ourSide} IN ('blue', 'red')`),
    check("scenario_game_first_pick", sql`${t.firstPick} IN ('us', 'them')`),
    check("scenario_game_winner", sql`${t.winner} IS NULL OR ${t.winner} IN ('us', 'them')`),
  ],
);

export const scenarioAction = sqliteTable(
  "scenario_action",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    scenarioId: text("scenario_id")
      .notNull()
      .references(() => scenario.id, { onDelete: "cascade" }),
    scenarioGameId: integer("scenario_game_id")
      .notNull()
      .references(() => scenarioGame.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    kind: text("kind", { enum: ["ban", "pick"] }).notNull(),
    team: text("team", { enum: ["us", "them"] }).notNull(),
    championId: text("champion_id").notNull(),
  },
  (t) => [
    uniqueIndex("scenario_action_seq").on(t.scenarioGameId, t.seq),
    index("scenario_action_scenario").on(t.scenarioId, t.seq),
    check("scenario_action_seq_range", sql`${t.seq} BETWEEN 1 AND 20`),
    check("scenario_action_kind", sql`${t.kind} IN ('ban', 'pick')`),
    check("scenario_action_team", sql`${t.team} IN ('us', 'them')`),
  ],
);
