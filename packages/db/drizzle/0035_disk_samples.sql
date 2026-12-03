CREATE TABLE `disk_samples` (
	`path` text NOT NULL,
	`day` text NOT NULL,
	`used` integer NOT NULL,
	`total` integer NOT NULL,
	`at` integer NOT NULL,
	PRIMARY KEY(`path`, `day`)
);
--> statement-breakpoint
CREATE INDEX `disk_samples_day` ON `disk_samples` (`day`);