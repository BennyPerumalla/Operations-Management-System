CREATE TABLE IF NOT EXISTS `calls` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant` text NOT NULL,
	`at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `window_idx` ON `calls` (`tenant`,`at`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `carrier` (
	`case_id` text PRIMARY KEY NOT NULL,
	`operation` text NOT NULL,
	`outcome` text NOT NULL,
	`at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `cases` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant` text NOT NULL,
	`awb` text NOT NULL,
	`revision` integer NOT NULL,
	`payload` text NOT NULL,
	`updated` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `tenant_shipment` ON `cases` (`tenant`,`awb`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `workspaces` (
	`id` text PRIMARY KEY NOT NULL,
	`policies` text NOT NULL,
	`created` integer NOT NULL,
	`mode` text DEFAULT 'demo' NOT NULL,
	`tms_key` text,
	`tms_base_url` text
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `opt_outs` (
	`tenant` text NOT NULL,
	`phone_hash` text NOT NULL,
	`awb` text NOT NULL,
	`at` integer NOT NULL,
	PRIMARY KEY (`tenant`, `phone_hash`)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `regressions` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant` text NOT NULL,
	`name` text NOT NULL,
	`payload` text NOT NULL,
	`created` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `voice_calls` (
	`id` text PRIMARY KEY NOT NULL,
	`tenant` text NOT NULL,
	`case_id` text NOT NULL,
	`awb` text NOT NULL,
	`status` text NOT NULL,
	`script` text NOT NULL,
	`external_ref` text,
	`created` integer NOT NULL,
	`updated` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `voice_case_idx` ON `voice_calls` (`tenant`,`case_id`);
