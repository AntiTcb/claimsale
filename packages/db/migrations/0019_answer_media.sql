CREATE TABLE `comment_media` (
	`id` text PRIMARY KEY NOT NULL,
	`item_id` text NOT NULL,
	`uploader_id` text NOT NULL,
	`comment_id` text,
	`kind` text NOT NULL,
	`r2_key` text NOT NULL,
	`content_type` text NOT NULL,
	`bytes` integer NOT NULL,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	`duration_ms` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`uploader_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`comment_id`) REFERENCES `comments`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `comment_media_r2_key_unique` ON `comment_media` (`r2_key`);--> statement-breakpoint
CREATE INDEX `comment_media_item` ON `comment_media` (`item_id`);--> statement-breakpoint
CREATE INDEX `comment_media_comment` ON `comment_media` (`comment_id`,`created_at`);