ALTER TABLE "module_versions" ADD COLUMN "parent_version" integer;--> statement-breakpoint
ALTER TABLE "module_versions" ADD COLUMN "summary" text;--> statement-breakpoint
ALTER TABLE "records" ADD COLUMN "module_version" integer;--> statement-breakpoint
ALTER TABLE "builds" ADD COLUMN "module_id" text;--> statement-breakpoint
ALTER TABLE "builds" ADD COLUMN "base_version" integer;--> statement-breakpoint
ALTER TABLE "builds" ADD COLUMN "summary" text;--> statement-breakpoint
ALTER TABLE "builds" ADD COLUMN "revert_to" integer;