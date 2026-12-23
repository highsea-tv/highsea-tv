DROP INDEX `movie_metadata_imdb`;--> statement-breakpoint
CREATE INDEX `movie_metadata_imdb` ON `movie_metadata` (`imdb_id`,`original_title`);--> statement-breakpoint
DROP INDEX `versions_item`;--> statement-breakpoint
CREATE INDEX `versions_item` ON `versions` (`item_id`,`position`,`file_id`);--> statement-breakpoint
CREATE INDEX `media_items_rss` ON `media_items` (`type`,`monitored`,`id`,`tmdb_id`,`title`,`year`,`path`,`status`,`cutoff_unmet`,`show_id`) WHERE show_id IS NULL;--> statement-breakpoint
CREATE INDEX `media_items_wants_below` ON `media_items` (`show_id`,`type`,`monitored`,`release_date`,`cutoff_unmet`,`id`) WHERE show_id IS NOT NULL;