export * from "./panel.ts";

/** Отговорът на `GET /api/health`. */
export type HealthResponse = {
  server: "ok";
  database: "ok" | "error";
};

/**
 * Ролите, за които се избира модел: KOLEGA, колегите, строителят и генерирането на код.
 * Всяка роля има свой модел в конфигурацията.
 */
export const MODEL_ROLES = ["kolega", "colleague", "builder", "codegen"] as const;

export type ModelRole = (typeof MODEL_ROLES)[number];

/**
 * Id-то на строителя в чата. Строителят не е модул и няма свой екран, затова приложението
 * не води при него, когато той отговаря.
 */
export const BUILDER_ID = "builder";

export type * from "./chat.ts";
export * from "./documents.ts";
export type * from "./memory.ts";
export type * from "./settings.ts";
