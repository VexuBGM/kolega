CREATE TABLE "chat_starts" (
	"owner_id" text NOT NULL,
	"chat" text NOT NULL,
	"after_message_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_starts_owner_id_chat_pk" PRIMARY KEY("owner_id","chat")
);
