CREATE TABLE `job_stages` (
	`jobId` text NOT NULL,
	`stage` text NOT NULL,
	`status` text NOT NULL,
	`artifactPath` text,
	`sha256` text,
	`provider` text,
	`model` text,
	`promptVersion` text,
	`startedAt` text,
	`finishedAt` text,
	PRIMARY KEY(`jobId`, `stage`)
);
--> statement-breakpoint
CREATE TABLE `jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`topicId` text,
	`dir` text NOT NULL,
	`status` text NOT NULL,
	`error` text,
	`createdAt` text NOT NULL,
	`updatedAt` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `oauth_tokens` (
	`platform` text NOT NULL,
	`accountId` text NOT NULL,
	`ciphertext` text NOT NULL,
	`keyVersion` text NOT NULL,
	`scopes` text,
	`updatedAt` text NOT NULL,
	PRIMARY KEY(`platform`, `accountId`)
);
--> statement-breakpoint
CREATE TABLE `topics` (
	`id` text PRIMARY KEY NOT NULL,
	`question` text NOT NULL,
	`category` text NOT NULL,
	`source` text NOT NULL,
	`status` text NOT NULL,
	`rejectReason` text,
	`jobId` text,
	`updatedAt` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `topics_question_unique` ON `topics` (`question`);--> statement-breakpoint
CREATE TABLE `uploads` (
	`jobId` text NOT NULL,
	`platform` text NOT NULL,
	`status` text NOT NULL,
	`remoteId` text,
	`url` text,
	`privacyRequested` text,
	`privacyReported` text,
	`madeForKidsReported` integer,
	`attempts` integer DEFAULT 0 NOT NULL,
	`lastError` text,
	`updatedAt` text NOT NULL,
	PRIMARY KEY(`jobId`, `platform`)
);
