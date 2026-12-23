ALTER TABLE `movie_metadata` ADD `imdb_id` text;--> statement-breakpoint
-- from the stored answers, as `movieColumns` in @highsea-tv/metadata reads them for a new one
UPDATE `movie_metadata` SET `imdb_id` = nullif(trim(coalesce(
	json_extract(`data`, '$.external_ids.imdb_id'), json_extract(`data`, '$.imdb_id'), ''
)), '') WHERE json_valid(`data`);--> statement-breakpoint
CREATE INDEX `movie_metadata_imdb` ON `movie_metadata` (`imdb_id`);