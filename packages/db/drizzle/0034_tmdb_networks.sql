CREATE TABLE `tmdb_networks` (
	`id` integer PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`search_name` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `tmdb_networks_search` ON `tmdb_networks` (`search_name`);