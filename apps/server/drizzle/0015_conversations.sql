-- Разговорите (#210). Отметките от `chat_starts` (#180) стават разговори: съобщенията до
-- отметката са един разговор, а по-новите са следващият (текущият). Чат без отметка е един разговор.
CREATE TABLE "conversations" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "conversations_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"owner_id" text NOT NULL,
	"chat" text NOT NULL,
	"title" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "chat_messages" ADD COLUMN "conversation_id" integer;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "conversation_id" integer;--> statement-breakpoint
INSERT INTO "conversations" ("owner_id", "chat", "created_at", "updated_at")
SELECT m."owner_id", coalesce(m."chat_module_id", ''), min(m."created_at"), max(m."created_at")
FROM "chat_messages" m
LEFT JOIN "chat_starts" s ON s."owner_id" = m."owner_id" AND s."chat" = coalesce(m."chat_module_id", '')
WHERE s."after_message_id" IS NULL OR m."id" <= s."after_message_id"
GROUP BY m."owner_id", coalesce(m."chat_module_id", '')
ORDER BY min(m."id");--> statement-breakpoint
INSERT INTO "conversations" ("owner_id", "chat", "created_at", "updated_at")
SELECT s."owner_id", s."chat", s."created_at", greatest(s."created_at", max(m."created_at"))
FROM "chat_starts" s
LEFT JOIN "chat_messages" m ON m."owner_id" = s."owner_id" AND coalesce(m."chat_module_id", '') = s."chat" AND m."id" > s."after_message_id"
GROUP BY s."owner_id", s."chat", s."created_at"
ORDER BY s."created_at";--> statement-breakpoint
UPDATE "chat_messages" m SET "conversation_id" = (
	SELECT CASE WHEN s."after_message_id" IS NOT NULL AND m."id" > s."after_message_id" THEN max(c."id") ELSE min(c."id") END
	FROM "conversations" c
	LEFT JOIN "chat_starts" s ON s."owner_id" = c."owner_id" AND s."chat" = c."chat"
	WHERE c."owner_id" = m."owner_id" AND c."chat" = coalesce(m."chat_module_id", '')
	GROUP BY s."after_message_id"
);--> statement-breakpoint
UPDATE "documents" d SET "conversation_id" = coalesce(
	(SELECT m."conversation_id" FROM "chat_messages" m
		WHERE m."owner_id" = d."owner_id" AND coalesce(m."chat_module_id", '') = coalesce(d."chat", '') AND m."created_at" >= d."created_at"
		ORDER BY m."id" LIMIT 1),
	(SELECT max(c."id") FROM "conversations" c
		WHERE c."owner_id" = d."owner_id" AND c."chat" = coalesce(d."chat", ''))
);--> statement-breakpoint
ALTER TABLE "chat_messages" ALTER COLUMN "conversation_id" SET NOT NULL;--> statement-breakpoint
CREATE INDEX "conversations_owner_chat_idx" ON "conversations" USING btree ("owner_id","chat","id");--> statement-breakpoint
CREATE INDEX "chat_messages_conversation_idx" ON "chat_messages" USING btree ("conversation_id","id");--> statement-breakpoint
DROP TABLE "chat_starts" CASCADE;
