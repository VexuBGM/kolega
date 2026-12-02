ALTER TABLE "chat_messages" ADD COLUMN "module_id" text;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD COLUMN "choices" jsonb;