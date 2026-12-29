CREATE TABLE `feedback` (
	`id` text PRIMARY KEY NOT NULL,
	`invoice_id` text NOT NULL,
	`from_user_id` text NOT NULL,
	`to_user_id` text NOT NULL,
	`from_role` text NOT NULL,
	`rating` text NOT NULL,
	`comment` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`invoice_id`) REFERENCES `invoices`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`from_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`to_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `feedback_invoice_author` ON `feedback` (`invoice_id`,`from_user_id`);--> statement-breakpoint
CREATE INDEX `feedback_recipient` ON `feedback` (`to_user_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `invoices` ADD `adjustment_reason` text;