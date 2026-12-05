import { integer, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";

/** Частите на спецификацията, които строителят пълни. Ключовете са тези на `ModuleSpec`. */
export type SpecDraft = {
  name?: string;
  description?: string;
  recordTypes?: unknown[];
  /** Връзките към други колеги: строителят не ги сменя, но промяната ги пази (#64). */
  links?: unknown[];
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
  /**
   * `open` води строителят, `paused` е чернова, докато говори KOLEGA, `done` е включен
   * колега или приета промяна, `cancelled` е отказана промяна или отмяна (#64).
   */
  state: text("state", { enum: ["open", "paused", "done", "cancelled"] }).notNull(),
  /**
   * Чатът, в който е започнато строенето (#212): отделният чат на колега при промяна от
   * екрана му. Празно значи главният чат. Строенето продължава само в своя чат.
   */
  chat: text("chat"),
  /** Промяна на готов колега (#64): кой е той. Празно значи нов колега. */
  moduleId: text("module_id"),
  /** Версията на колегата, от която тръгва промяната. */
  baseVersion: integer("base_version"),
  /** Краткото описание на промяната: влиза в списъка с версии. */
  summary: text("summary"),
  /** Отмяна (#64): към коя версия да се върне колегата след потвърждение. */
  revertTo: integer("revert_to"),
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
