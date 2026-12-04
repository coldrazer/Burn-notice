PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_scenario_action` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`scenario_id` text NOT NULL,
	`scenario_game_id` integer NOT NULL,
	`seq` integer NOT NULL,
	`kind` text NOT NULL,
	`team` text NOT NULL,
	`champion_id` text NOT NULL,
	FOREIGN KEY (`scenario_id`) REFERENCES `scenario`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`scenario_game_id`) REFERENCES `scenario_game`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "scenario_action_seq_range" CHECK("__new_scenario_action"."seq" BETWEEN 1 AND 20),
	CONSTRAINT "scenario_action_kind" CHECK("__new_scenario_action"."kind" IN ('ban', 'pick')),
	CONSTRAINT "scenario_action_team" CHECK("__new_scenario_action"."team" IN ('us', 'them'))
);
--> statement-breakpoint
INSERT INTO `__new_scenario_action`("id", "scenario_id", "scenario_game_id", "seq", "kind", "team", "champion_id") SELECT "id", "scenario_id", "scenario_game_id", "seq", "kind", "team", "champion_id" FROM `scenario_action`;--> statement-breakpoint
DROP TABLE `scenario_action`;--> statement-breakpoint
ALTER TABLE `__new_scenario_action` RENAME TO `scenario_action`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `scenario_action_seq` ON `scenario_action` (`scenario_game_id`,`seq`);--> statement-breakpoint
CREATE INDEX `scenario_action_scenario` ON `scenario_action` (`scenario_id`,`seq`);--> statement-breakpoint
CREATE TABLE `__new_scenario` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`our_team_id` text NOT NULL,
	`opp_team_id` text NOT NULL,
	`best_of` integer NOT NULL,
	`fearless_mode` text NOT NULL,
	`source_series_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "scenario_name_len" CHECK(length("__new_scenario"."name") BETWEEN 1 AND 200),
	CONSTRAINT "scenario_best_of" CHECK("__new_scenario"."best_of" IN (1, 3, 5)),
	CONSTRAINT "scenario_fearless" CHECK("__new_scenario"."fearless_mode" IN ('hard', 'off')),
	CONSTRAINT "scenario_teams_differ" CHECK("__new_scenario"."our_team_id" <> "__new_scenario"."opp_team_id")
);
--> statement-breakpoint
INSERT INTO `__new_scenario`("id", "name", "our_team_id", "opp_team_id", "best_of", "fearless_mode", "source_series_id", "created_at", "updated_at") SELECT "id", "name", "our_team_id", "opp_team_id", "best_of", "fearless_mode", "source_series_id", "created_at", "updated_at" FROM `scenario`;--> statement-breakpoint
DROP TABLE `scenario`;--> statement-breakpoint
ALTER TABLE `__new_scenario` RENAME TO `scenario`;--> statement-breakpoint
CREATE INDEX `scenario_updated` ON `scenario` (`updated_at`,`id`);--> statement-breakpoint
CREATE TABLE `__new_scenario_game` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`scenario_id` text NOT NULL,
	`game_number` integer NOT NULL,
	`our_side` text NOT NULL,
	`first_pick` text NOT NULL,
	`winner` text,
	FOREIGN KEY (`scenario_id`) REFERENCES `scenario`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "scenario_game_number_range" CHECK("__new_scenario_game"."game_number" BETWEEN 1 AND 5),
	CONSTRAINT "scenario_game_side" CHECK("__new_scenario_game"."our_side" IN ('blue', 'red')),
	CONSTRAINT "scenario_game_first_pick" CHECK("__new_scenario_game"."first_pick" IN ('us', 'them')),
	CONSTRAINT "scenario_game_winner" CHECK("__new_scenario_game"."winner" IS NULL OR "__new_scenario_game"."winner" IN ('us', 'them'))
);
--> statement-breakpoint
INSERT INTO `__new_scenario_game`("id", "scenario_id", "game_number", "our_side", "first_pick", "winner") SELECT "id", "scenario_id", "game_number", "our_side", "first_pick", "winner" FROM `scenario_game`;--> statement-breakpoint
DROP TABLE `scenario_game`;--> statement-breakpoint
ALTER TABLE `__new_scenario_game` RENAME TO `scenario_game`;--> statement-breakpoint
CREATE UNIQUE INDEX `scenario_game_number` ON `scenario_game` (`scenario_id`,`game_number`);