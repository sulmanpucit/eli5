CREATE TABLE `job_variations` (
	`jobId` text PRIMARY KEY NOT NULL,
	`topicId` text NOT NULL,
	`structure` text NOT NULL,
	`hookStyle` text NOT NULL,
	`analogyWorld` text NOT NULL,
	`musicTrackId` text,
	`createdAt` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `job_stages` ADD `inputSha` text;--> statement-breakpoint
ALTER TABLE `job_stages` ADD `meta` text;