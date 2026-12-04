-- Reverse of 0000_init: remove every app table (and with them, all saved scenarios).
DROP TABLE IF EXISTS `scenario_action`;
--> statement-breakpoint
DROP TABLE IF EXISTS `scenario_game`;
--> statement-breakpoint
DROP TABLE IF EXISTS `scenario`;
