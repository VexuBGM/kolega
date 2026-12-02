import { index, integer, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";

/**
 * Документите, дадени на колеги (#69). Самият файл е в папката за документи под `id`,
 * а тук е описанието му и извлеченият текст по страници.
 * Изтритият документ остава с `deleted_at` 30 дни (кошчето), после се трие и файлът.
 */
export const documents = pgTable(
  "documents",
  {
    id: text("id").primaryKey(),
    ownerId: text("owner_id").notNull(),
    /** Модулът на колегата. Празно значи, че KOLEGA още пита на кого да го даде. */
    moduleId: text("module_id"),
    name: text("name").notNull(),
    /** Разширението на файла с малки букви: pdf, docx, png и т.н. */
    format: text("format").notNull(),
    size: integer("size").notNull(),
    sha256: text("sha256").notNull(),
    /**
     * - `awaiting`: чака отговор на въпрос (на кой колега, заменя ли стария);
     * - `processing`, `ready`, `failed`: вж. `DocumentStatus`.
     */
    status: text("status", { enum: ["awaiting", "processing", "ready", "failed"] }).notNull(),
    /** Отделният чат на колега, от който е качен (#67). Празно значи главният чат. */
    chat: text("chat"),
    /** Документът със същото име, който новият може да замени. */
    replaces: text("replaces"),
    /** Текстът по страници, когато е извлечен. */
    pages: jsonb("pages").$type<string[]>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [index("documents_owner_module_idx").on(table.ownerId, table.moduleId)],
);
