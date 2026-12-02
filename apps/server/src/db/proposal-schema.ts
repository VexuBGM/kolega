import { index, integer, json, pgTable, text, timestamp } from "drizzle-orm/pg-core";

/**
 * Предложенията между колегите (#66): един колега предлага запис в данните на друг,
 * а потребителят го приема или отказва. Приетото се записва при собственика с автор
 * „прието предложение“. Нищо не се трие: остава и отказаното.
 */
export const proposals = pgTable(
  "proposals",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    ownerId: text("owner_id").notNull(),
    /** Модулът на колегата, който предлага. */
    fromModuleId: text("from_module_id").notNull(),
    /** Модулът, в чиито данни ще е записът (собственикът). */
    toModuleId: text("to_module_id").notNull(),
    type: text("type").notNull(),
    /** `json`, не `jsonb`: полетата остават в реда, в който са предложени. */
    fields: json("fields").$type<Record<string, unknown>>().notNull(),
    status: text("status", { enum: ["pending", "accepted", "declined"] })
      .notNull()
      .default("pending"),
    /** Отговорът в чата, под който е картата. Празно, докато ходът не е записан. */
    messageId: integer("message_id"),
    /** Записът, направен при приемане. */
    recordId: text("record_id"),
    /** Кога предложилият колега е научил съдбата на предложението. */
    notifiedAt: timestamp("notified_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (table) => [
    index("proposals_message_idx").on(table.ownerId, table.messageId),
    index("proposals_from_idx").on(table.ownerId, table.fromModuleId),
  ],
);
