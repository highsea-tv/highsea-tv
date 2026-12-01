CREATE TABLE `indexer_clearances` (
	`origin` text NOT NULL,
	`egress` text NOT NULL,
	`data` text NOT NULL,
	`earned_at` integer NOT NULL,
	`expires_at` integer,
	PRIMARY KEY(`origin`, `egress`)
);
