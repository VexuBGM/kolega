import { pgTable, text } from "drizzle-orm/pg-core";

/**
 * Малки настройки на самото приложение във вид ключ и стойност.
 * Това е първата таблица: с нея migrations имат какво да създадат.
 */
export const appMeta = pgTable("app_meta", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

export * from "./chat-schema.ts";
