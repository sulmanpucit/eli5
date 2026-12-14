CREATE TABLE `ops_state` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`updatedAt` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `pipeline_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`trigger` text,
	`slotDate` text,
	`slotIndex` integer,
	`jobId` text,
	`outcome` text,
	`runUrl` text,
	`startedAt` text NOT NULL,
	`finishedAt` text
);
--> statement-breakpoint
CREATE TABLE `slots` (
	`slotDate` text NOT NULL,
	`slotIndex` integer NOT NULL,
	`goLiveAt` text NOT NULL,
	`status` text NOT NULL,
	`jobId` text,
	`attempts` integer DEFAULT 0 NOT NULL,
	`lastError` text,
	`updatedAt` text NOT NULL,
	PRIMARY KEY(`slotDate`, `slotIndex`)
);
--> statement-breakpoint
CREATE TABLE `video_log` (
	`jobId` text PRIMARY KEY NOT NULL,
	`topicId` text,
	`question` text,
	`category` text,
	`hookStyle` text,
	`structure` text,
	`analogyWorld` text,
	`voice` text,
	`ttsProvider` text,
	`styleJson` text,
	`durationMs` integer,
	`factcheckClaims` integer,
	`factcheckPassing` integer,
	`factcheckAttempt` integer,
	`costUsd` real,
	`costBreakdownJson` text,
	`title` text,
	`description` text,
	`tagsJson` text,
	`videoSha256` text,
	`artifactRunId` text,
	`createdAt` text NOT NULL,
	`updatedAt` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `jobs` ADD `artifactRunId` text;--> statement-breakpoint
ALTER TABLE `jobs` ADD `artifactName` text;--> statement-breakpoint
ALTER TABLE `uploads` ADD `attemptStartedAt` text;--> statement-breakpoint
ALTER TABLE `uploads` ADD `reconcileFirstMissingAt` text;--> statement-breakpoint
ALTER TABLE `uploads` ADD `reconcileCheckedAt` text;--> statement-breakpoint
ALTER TABLE `uploads` ADD `publishAt` text;--> statement-breakpoint
ALTER TABLE `uploads` ADD `sentJson` text;