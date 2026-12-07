CREATE TABLE `stock_clips` (
	`jobId` text NOT NULL,
	`beatId` text NOT NULL,
	`provider` text NOT NULL,
	`providerId` text NOT NULL,
	`pageUrl` text NOT NULL,
	`author` text,
	`authorUrl` text,
	`license` text NOT NULL,
	`query` text NOT NULL,
	`downloadedAt` text NOT NULL,
	`fileSha256` text NOT NULL,
	PRIMARY KEY(`jobId`, `beatId`)
);
--> statement-breakpoint
CREATE TABLE `stock_search_cache` (
	`provider` text NOT NULL,
	`queryNorm` text NOT NULL,
	`responseJson` text NOT NULL,
	`fetchedAt` text NOT NULL,
	PRIMARY KEY(`provider`, `queryNorm`)
);
--> statement-breakpoint
ALTER TABLE `job_variations` ADD `style` text;--> statement-breakpoint
ALTER TABLE `uploads` ADD `thumbnail` text;