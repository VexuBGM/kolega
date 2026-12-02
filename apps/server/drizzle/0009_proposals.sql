CREATE TABLE "proposals" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "proposals_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"owner_id" text NOT NULL,
	"from_module_id" text NOT NULL,
	"to_module_id" text NOT NULL,
	"type" text NOT NULL,
	"fields" json NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"message_id" integer,
	"record_id" text,
	"notified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "proposals_message_idx" ON "proposals" USING btree ("owner_id","message_id");--> statement-breakpoint
CREATE INDEX "proposals_from_idx" ON "proposals" USING btree ("owner_id","from_module_id");