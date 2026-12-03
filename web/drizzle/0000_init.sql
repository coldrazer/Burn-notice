CREATE TABLE `scenario` (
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
CREATE TABLE `scenario_action` (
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
CREATE UNIQUE INDEX `scenario_action_seq` ON `scenario_action` (`scenario_game_id`,`seq`);--> statement-breakpoint
CREATE INDEX `scenario_action_scenario` ON `scenario_action` (`scenario_id`);--> statement-breakpoint
CREATE TABLE `scenario_game` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`scenario_id` text NOT NULL,
	`game_number` integer NOT NULL,
	`our_side` text NOT NULL,
	`first_pick` text NOT NULL,
	`winner` text,
	FOREIGN KEY (`scenario_id`) REFERENCES `scenario`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `scenario_game_number` ON `scenario_game` (`scenario_id`,`game_number`);