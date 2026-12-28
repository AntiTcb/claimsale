CREATE TABLE `discord_posts` (
	`key` text PRIMARY KEY NOT NULL,
	`sale_id` text NOT NULL,
	`item_id` text,
	`event` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`due_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`sale_id`) REFERENCES `sales`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `discord_posts_due` ON `discord_posts` (`status`,`due_at`);--> statement-breakpoint
CREATE INDEX `discord_posts_sale` ON `discord_posts` (`sale_id`);--> statement-breakpoint
CREATE TABLE `discord_webhooks` (
	`seller_id` text PRIMARY KEY NOT NULL,
	`webhook_id` text NOT NULL,
	`token` text NOT NULL,
	`events` text NOT NULL,
	`broken_at` integer,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`seller_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `sales` ADD `discord_posts` integer DEFAULT false NOT NULL;