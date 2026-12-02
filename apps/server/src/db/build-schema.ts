import { integer, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";

/** Частите на спецификацията, които строителят пълни. Ключовете са тези на `ModuleSpec`. */
export type SpecDraft = {
  name?: string;
  description?: string;
  recordTypes?: unknown[];
  purposes?: string[];
  instructions?: string;
  panel?: string;
};

/**
 * Строене на нов колега: чернова на спецификацията и докъде е стигнал разговорът (#62).
 * Съобщенията от строенето са в `chat_messages` с `build_id`.
 */
export const builds = pgTable("builds", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  ownerId: text("owner_id").notNull(),
  /** Заявката от KOLEGA с 1–2 изречения. */
  request: text("request").notNull(),
  /** `open` води строителят, `paused` е чернова, докато говори KOLEGA, `done` е включен колега. */
  state: text("state", { enum: ["open", "paused", "done"] }).notNull(),
  /** Колко подробно да пита строителят. Празно значи, че потребителят още не е избрал. */
  detail: text("detail", { enum: ["detailed", "medium", "short", "auto"] }),
  spec: jsonb("spec").$type<SpecDraft>().notNull().default({}),
  /** Кои части от спецификацията е решил строителят сам. */
  proposed: jsonb("proposed").$type<string[]>().notNull().default([]),
  /**
   * Черновата на кода на панела (#63). Празно значи, че панелът още не е строен или
   * спецификацията е сменена след това. Остава и когато кодът не се е събрал.
   */
  panelSource: text("panel_source"),
  /** Събраният панел за прегледа. Празно, ако последният код не се е събрал. */
  panelHtml: text("panel_html"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
