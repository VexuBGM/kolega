import { index, integer, jsonb, pgTable, text, timestamp, unique } from "drizzle-orm/pg-core";

/** Всеки ред във всяка таблица има собственик (#16). */
const ownerId = () => text("owner_id").notNull();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

/**
 * Малки настройки на самото приложение във вид ключ и стойност.
 * Това е първата таблица: с нея migrations имат какво да създадат.
 */
export const appMeta = pgTable("app_meta", {
  ownerId: ownerId(),
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

/**
 * Един модул (колега). Какъв е, казва текущата му версия в `module_versions`.
 * Изтритият колега е в кошчето с `deleted_at`: връща се оттам или след 30 дни се трие завинаги (#67).
 */
export const modules = pgTable("modules", {
  id: text("id").primaryKey(),
  ownerId: ownerId(),
  name: text("name").notNull(),
  currentVersion: integer("current_version").notNull(),
  createdAt: createdAt(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
});

/** Версия на модула: спецификацията му като Markdown, както е заредена (ADR 0001). */
export const moduleVersions = pgTable(
  "module_versions",
  {
    id: text("id").primaryKey(),
    ownerId: ownerId(),
    moduleId: text("module_id")
      .notNull()
      .references(() => modules.id),
    version: integer("version").notNull(),
    specMarkdown: text("spec_markdown").notNull(),
    /** Кодът на панела (TSX). Няма го, ако колегата е без панел. */
    panelSource: text("panel_source"),
    /** Събраният панел: един самостоятелен HTML. Пази се, за да не се събира при всяко отваряне. */
    panelHtml: text("panel_html"),
    /** От какво е събран `panel_html`. Сменя се кодът или сборката: събира се наново. */
    panelBuildKey: text("panel_build_key"),
    /** Грешката от последната сборка като текст, ако кодът не се събира. */
    panelBuildError: text("panel_build_error"),
    /** От коя версия е направена с промяна (#64). Първата версия няма такава. */
    parentVersion: integer("parent_version"),
    /** Кратко описание на промяната за списъка с версии. Първата версия няма. */
    summary: text("summary"),
    createdAt: createdAt(),
  },
  (table) => [unique().on(table.moduleId, table.version)],
);

/** Съдържанието на един запис: полетата му и целта, към която сочи. */
export type RecordSnapshot = {
  fields: Record<string, unknown>;
  goalId: string | null;
};

/**
 * Записите на всички модули (ADR 0002). Полетата са в JSON и се проверяват от входа
 * за данните по типа запис от спецификацията. Целите са записи от вградения тип.
 * Изтритият запис остава с `deleted_at`, за да може да се върне.
 */
export const records = pgTable(
  "records",
  {
    id: text("id").primaryKey(),
    ownerId: ownerId(),
    moduleId: text("module_id")
      .notNull()
      .references(() => modules.id),
    type: text("type").notNull(),
    fields: jsonb("fields").$type<Record<string, unknown>>().notNull(),
    goalId: text("goal_id"),
    /**
     * С коя версия на модула е направен записът (#64). Ако тази версия се отмени,
     * записът се скрива, а при връщането ѝ се показва пак. Старите записи нямат версия.
     */
    moduleVersion: integer("module_version"),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    index("records_module_type_idx").on(table.moduleId, table.type),
    index("records_goal_idx").on(table.goalId),
  ],
);

/** История: всяка промяна на запис със стойностите преди и след нея и с автора ѝ. */
export const recordChanges = pgTable(
  "record_changes",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    ownerId: ownerId(),
    moduleId: text("module_id")
      .notNull()
      .references(() => modules.id),
    recordId: text("record_id")
      .notNull()
      .references(() => records.id),
    action: text("action").notNull(),
    author: text("author").notNull(),
    before: jsonb("before").$type<RecordSnapshot>(),
    after: jsonb("after").$type<RecordSnapshot>(),
    createdAt: createdAt(),
  },
  (table) => [index("record_changes_record_idx").on(table.recordId)],
);

export * from "./build-schema.ts";
export * from "./chat-schema.ts";
export * from "./document-schema.ts";
export * from "./memory-schema.ts";
export * from "./proposal-schema.ts";
