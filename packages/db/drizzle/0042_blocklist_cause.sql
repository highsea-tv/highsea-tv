ALTER TABLE `blocklist` ADD `cause` text DEFAULT 'failed' NOT NULL;--> statement-breakpoint
UPDATE `blocklist` SET `cause` = CASE
  WHEN `reason` IN ('Removed from the queue and blocklisted.', 'Replaced from Activity.') THEN 'you'
  WHEN `reason` LIKE 'No seeds for %' THEN 'stalled'
  WHEN EXISTS (
    SELECT 1 FROM `history`
    WHERE `history`.`item_id` = `blocklist`.`item_id`
      AND `history`.`type` = 'import-failed'
      AND `history`.`source_title` = `blocklist`.`release_title`
  ) THEN 'import'
  ELSE 'failed'
END;
