import { index, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

/**
 * Паметта: кратки факти за потребителя, които остават между разговорите (#59).
 * Фактът без модул е в общата памет на KOLEGA, а с модул е само на този колега.
 * Изтритият факт остава с `deleted_at`, както записите, за да може да се върне (#16).
 */
export const memoryFacts = pgTable(
  "memory_facts",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    ownerId: text("owner_id").notNull(),
    /** Модулът на колегата, чийто е фактът. Празно значи общата памет на KOLEGA. */
    moduleId: text("module_id"),
    text: text("text").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [index("memory_facts_owner_idx").on(table.ownerId, table.moduleId)],
);
