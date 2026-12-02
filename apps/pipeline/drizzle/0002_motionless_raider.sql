CREATE TABLE `topic_pairs` (
	`a` text NOT NULL,
	`b` text NOT NULL,
	`verdict` text NOT NULL,
	`reason` text,
	`updatedAt` text NOT NULL,
	PRIMARY KEY(`a`, `b`)
);
--> statement-breakpoint
ALTER TABLE `topics` ADD `safety` text;--> statement-breakpoint
ALTER TABLE `topics` ADD `safetyReason` text;--> statement-breakpoint
ALTER TABLE `topics` ADD `duplicateOf` text;