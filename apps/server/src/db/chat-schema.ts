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
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("chat_messages_owner_idx").on(table.ownerId, table.id)],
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
 * Откъде започва текущият разговор във всеки чат (#180). Бутонът „Нов разговор“ записва
 * последното съобщение дотогава: по-старите остават в базата, но не се показват и не
 * отиват към модела. Липсващ ред значи, че чатът още не е започван наново.
 */
export const chatStarts = pgTable(
  "chat_starts",
  {
    ownerId: text("owner_id").notNull(),
    /** Модулът на колега с отделния му чат. Празен текст е главният чат. */
    chat: text("chat").notNull(),
    /** Последното съобщение от стария разговор. Показват се само по-новите. */
    afterMessageId: integer("after_message_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.ownerId, table.chat] })],
);
