ALTER TABLE `jobs` ADD `resumeAttempts` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `jobs` ADD `runMode` text;