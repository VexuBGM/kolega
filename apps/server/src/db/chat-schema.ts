import { index, integer, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";

/**
 * Историята на чата: по един ред за всяко съобщение, по реда на писане (`id` расте).
 * Пази се всичко и нищо не се трие (#16).
 */
export const chatMessages = pgTable(
  "chat_messages",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    ownerId: text("owner_id").notNull(),
    /** `user` е потребителят, `assistant` е KOLEGA. */
    role: text("role", { enum: ["user", "assistant"] }).notNull(),
    text: text("text").notNull(),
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
