/** app.sqlite: the coach's saved scenarios. Changed only through Drizzle migrations. */

import { integer, sqliteTable, text, uniqueIndex, index } from "drizzle-orm/sqlite-core";

export const scenario = sqliteTable("scenario", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  ourTeamId: text("our_team_id").notNull(),
  oppTeamId: text("opp_team_id").notNull(),
  bestOf: integer("best_of").notNull(),
  fearlessMode: text("fearless_mode", { enum: ["hard", "off"] }).notNull(),
  sourceSeriesId: text("source_series_id"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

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
  (t) => [uniqueIndex("scenario_game_number").on(t.scenarioId, t.gameNumber)],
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
    index("scenario_action_scenario").on(t.scenarioId),
  ],
);
