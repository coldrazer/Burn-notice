-- Reverse of 0001_constraints: rebuild the three tables without the CHECK constraints,
-- keeping every row. Runs with foreign keys OFF (see src/server/migrations.ts).
CREATE TABLE `__old_scenario` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`our_team_id` text NOT NULL,
	`opp_team_id` text NOT NULL,
	`best_of` integer NOT NULL,
	`fearless_mode` text NOT NULL,
	`source_series_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
INSERT INTO `__old_scenario` SELECT `id`, `name`, `our_team_id`, `opp_team_id`, `best_of`, `fearless_mode`, `source_series_id`, `created_at`, `updated_at` FROM `scenario`;
--> statement-breakpoint
DROP TABLE `scenario`;
--> statement-breakpoint
ALTER TABLE `__old_scenario` RENAME TO `scenario`;
--> statement-breakpoint
CREATE TABLE `__old_scenario_game` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`scenario_id` text NOT NULL,
	`game_number` integer NOT NULL,
	`our_side` text NOT NULL,
	`first_pick` text NOT NULL,
	`winner` text,
	FOREIGN KEY (`scenario_id`) REFERENCES `scenario`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__old_scenario_game` SELECT `id`, `scenario_id`, `game_number`, `our_side`, `first_pick`, `winner` FROM `scenario_game`;
--> statement-breakpoint
DROP TABLE `scenario_game`;
--> statement-breakpoint
ALTER TABLE `__old_scenario_game` RENAME TO `scenario_game`;
--> statement-breakpoint
CREATE UNIQUE INDEX `scenario_game_number` ON `scenario_game` (`scenario_id`,`game_number`);
--> statement-breakpoint
CREATE TABLE `__old_scenario_action` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`scenario_id` text NOT NULL,
	`scenario_game_id` integer NOT NULL,
	`seq` integer NOT NULL,
	`kind` text NOT NULL,
	`team` text NOT NULL,
	`champion_id` text NOT NULL,
	FOREIGN KEY (`scenario_id`) REFERENCES `scenario`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`scenario_game_id`) REFERENCES `scenario_game`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__old_scenario_action` SELECT `id`, `scenario_id`, `scenario_game_id`, `seq`, `kind`, `team`, `champion_id` FROM `scenario_action`;
--> statement-breakpoint
DROP TABLE `scenario_action`;
--> statement-breakpoint
ALTER TABLE `__old_scenario_action` RENAME TO `scenario_action`;
--> statement-breakpoint
CREATE UNIQUE INDEX `scenario_action_seq` ON `scenario_action` (`scenario_game_id`,`seq`);
--> statement-breakpoint
CREATE INDEX `scenario_action_scenario` ON `scenario_action` (`scenario_id`);
