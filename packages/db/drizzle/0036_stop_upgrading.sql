ALTER TABLE `media_items` ADD `stop_upgrading` integer;--> statement-breakpoint
CREATE INDEX `media_items_stop_upgrading` ON `media_items` (`type`,`sort_title`,`id`) WHERE stop_upgrading = 1;