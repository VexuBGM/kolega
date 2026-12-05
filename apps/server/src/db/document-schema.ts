import { sql } from "drizzle-orm";
import { customType, index, integer, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";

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
    /**
     * Строенето, по време на което е качен (#70): строителят го чете, а при включването
     * на колегата документът става негов.
     */
    buildId: integer("build_id"),
    /** Отделният чат на колега, от който е качен (#67). Празно значи главният чат. */
    chat: text("chat"),
    /**
     * Разговорът, в който е качен (#210): въпросите за документа и отговорите им са там.
     * Празно значи текущия разговор на чата.
     */
    conversationId: integer("conversation_id"),
    /** Документът със същото име, който новият може да замени. */
    replaces: text("replaces"),
    /** Текстът по страници, когато е извлечен. */
    pages: jsonb("pages").$type<string[]>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [index("documents_owner_module_idx").on(table.ownerId, table.moduleId)],
);

/** Вектор с произволна дължина: различните embedding модели дават различни дължини. */
const vector = customType<{ data: number[]; driverData: string }>({
  dataType: () => "vector",
  toDriver: (value) => `[${value.join(",")}]`,
  fromDriver: (value) => JSON.parse(value) as number[],
});

const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" });

/**
 * Частите на документите за търсенето в големи документи (#70). Всяка част е от една
 * страница. Колегата не се пази тук: търсенето минава през `documents`, затова изтрит
 * документ изчезва веднага, а документ от строене става на новия колега без преместване. Собственикът се пази и тук:
 * търсенето филтрира и по `owner_id` на частта (#165).
 */
export const documentChunks = pgTable(
  "document_chunks",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    ownerId: text("owner_id").notNull(),
    documentId: text("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    /** Страницата, от 1. */
    page: integer("page").notNull(),
    /** Последното заглавие преди частта, ако има. */
    heading: text("heading"),
    text: text("text").notNull(),
    /** Пълнотекстовото търсене: `simple`, защото PostgreSQL няма български stemmer. */
    search: tsvector("search").notNull().generatedAlwaysAs(sql`to_tsvector('simple', "text")`),
    /** Празно, ако embedding моделът не е бил достъпен: тогава частта се намира само по думи. */
    embedding: vector("embedding"),
    /** Моделът на вектора: вектори от различни модели не се сравняват. */
    embeddingModel: text("embedding_model"),
  },
  (table) => [
    index("document_chunks_document_idx").on(table.documentId),
    index("document_chunks_search_idx").using("gin", table.search),
  ],
);
