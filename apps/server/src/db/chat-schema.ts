import type { ChatAsk } from "@kolega/shared";
import { index, integer, jsonb, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";

/**
 * Историята на чата: по един ред за всяко съобщение, по реда на писане (`id` расте).
 * Пази се всичко и нищо не се трие (#16).
 */
export const chatMessages = pgTable(
  "chat_messages",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    ownerId: text("owner_id").notNull(),
    /** `user` е потребителят, `assistant` е KOLEGA или колега (вж. `moduleId`). */
    role: text("role", { enum: ["user", "assistant"] }).notNull(),
    text: text("text").notNull(),
    /** Модулът на колегата, написал отговора. Празно значи KOLEGA (или потребителя). */
    moduleId: text("module_id"),
    /** Имена на колеги, между които KOLEGA пита потребителя да избере. */
    choices: jsonb("choices").$type<string[]>(),
    /** Отделният чат на колега, в който е съобщението (#67). Празно значи главният чат. */
    chatModuleId: text("chat_module_id"),
    /** Кои колеги са питани, докато се е писал отговорът (#65). */
    asks: jsonb("asks").$type<ChatAsk[]>(),
    /** Строенето, към което е съобщението. Такива съобщения не влизат в контекста на KOLEGA. */
    buildId: integer("build_id"),
    /** Прегледът на панела от строенето под съобщението: ключът на сборката му (#63). */
    panelPreview: text("panel_preview"),
    /** Разговорът, в който е съобщението (#210). */
    conversationId: integer("conversation_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("chat_messages_owner_idx").on(table.ownerId, table.id),
    index("chat_messages_conversation_idx").on(table.conversationId, table.id),
  ],
);

/**
 * Настройки на потребителя във вид ключ и стойност, например гласът на KOLEGA.
 * Липсващ ред значи стойността по подразбиране.
 */
export const userSettings = pgTable(
  "user_settings",
  {
    ownerId: text("owner_id").notNull(),
    key: text("key").notNull(),
    value: text("value").notNull(),
  },
  (table) => [primaryKey({ columns: [table.ownerId, table.key] })],
);

/**
 * Разговорите във всеки чат (#210). „Нов разговор“ започва нов ред, а старите остават и се
 * отварят от менюто. Текущият разговор на един чат е последният му ред (най-голямото `id`).
 */
export const conversations = pgTable(
  "conversations",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    ownerId: text("owner_id").notNull(),
    /** Модулът на колега с отделния му чат. Празен текст е главният чат. */
    chat: text("chat").notNull(),
    /** Краткото заглавие от модела след първия отговор. Празно, докато го няма. */
    title: text("title"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** Кога е писано последно в разговора. */
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("conversations_owner_chat_idx").on(table.ownerId, table.chat, table.id)],
);
