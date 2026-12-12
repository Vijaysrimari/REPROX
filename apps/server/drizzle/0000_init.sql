CREATE TABLE IF NOT EXISTS `bundles` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`url` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`redaction_count` integer NOT NULL,
	`steps_original` integer NOT NULL,
	`steps_pruned` integer,
	`path` text NOT NULL,
	`baseline_run_id` text,
	`share_token_hash` text NOT NULL,
	`delete_token_hash` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `runs` (
	`id` text PRIMARY KEY NOT NULL,
	`bundle_id` text NOT NULL,
	`mode` text NOT NULL,
	`target_url` text,
	`status` text NOT NULL,
	`verdict` text,
	`per_run_json` text,
	`warnings_json` text,
	`started_at` integer,
	`finished_at` integer,
	`error` text,
	FOREIGN KEY (`bundle_id`) REFERENCES `bundles`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `artifacts` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`kind` text NOT NULL,
	`path` text NOT NULL,
	`bytes` integer NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `share_links` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`bundle_id` text NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`bundle_id`) REFERENCES `bundles`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_runs_bundle_id` ON `runs` (`bundle_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_artifacts_run_id` ON `artifacts` (`run_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_share_links_bundle_id` ON `share_links` (`bundle_id`);
