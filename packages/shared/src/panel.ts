/**
 * Общият вход на панела: какво може да поиска кодът в панела и в какъв вид.
 * Тези типове ги ползват сървърът, приложението и кодът вътре в панела.
 * В нито едно съобщение няма модул: кой колега пита, добавя приложението.
 */

/** Действията, които панелът може да поиска. Всичко друго се отказва. */
export const PANEL_TOOLS = ["records_list", "records_add"] as const;

export type PanelToolName = (typeof PANEL_TOOLS)[number];

export function isPanelTool(name: unknown): name is PanelToolName {
  return typeof name === "string" && (PANEL_TOOLS as readonly string[]).includes(name);
}

/** Запис, както го вижда панелът. Датите са текст във вида ISO 8601. */
export type PanelRecord = {
  id: string;
  type: string;
  fields: Record<string, unknown>;
  goalId: string | null;
  createdAt: string;
  updatedAt: string;
};

export type PanelListQuery = {
  type: string;
  /** Само записите, в които тези полета имат точно тези стойности. */
  where?: Record<string, unknown>;
  /** Период по поле с дата, включително двата края (ГГГГ-ММ-ДД). */
  period?: { field: string; from?: string; to?: string };
  goalId?: string;
  /** Числово поле, за което да се върнат сума и средно. */
  aggregate?: string;
  limit?: number;
};

export type PanelListResult = {
  records: PanelRecord[];
  /** Колко записа отговарят общо, не само върнатите. */
  count: number;
  hasMore: boolean;
  sum: number | null;
  average: number | null;
};

export type PanelAddInput = {
  type: string;
  fields: Record<string, unknown>;
  goalId?: string | null;
};

export type PanelIssue = { field: string; message: string };

export type PanelToolErrorCode =
  | "unknown_tool"
  | "invalid_arguments"
  | "invalid_record"
  | "invalid_query"
  | "not_found"
  /** Панелът вика общия вход твърде често (#109). */
  | "rate_limited"
  /** Записът е по-голям от тавана (#109). */
  | "too_large"
  /** Сървърът не отговаря. Това го казва приложението, не сървърът. */
  | "unavailable";

/** Отговорът на едно действие от панела. */
export type PanelToolResponse =
  | { ok: true; result: unknown }
  | { ok: false; error: { code: PanelToolErrorCode; message: string; issues: PanelIssue[] } };

/**
 * Ключът в контекста от приложението (MCP Apps `hostContext`), под който пристигат
 * tokens за стил: име на CSS променлива и стойността ѝ в момента.
 */
export const PANEL_TOKENS_KEY = "kolega/tokens";

/** Цветовете, които приложението подава на панела, за да изглежда като част от екрана. */
export const PANEL_COLOR_TOKENS = [
  "--background",
  "--surface",
  "--card",
  "--foreground",
  "--muted",
  "--muted-foreground",
  "--border",
  "--primary",
  "--primary-foreground",
  "--primary-text",
  "--primary-soft",
  "--success",
  "--success-soft",
  "--destructive",
] as const;

/** Шрифтовете, които приложението подава на панела. */
export const PANEL_FONT_TOKENS = ["--font-sans", "--font-display"] as const;

export type PanelTokens = Record<string, string>;

/** Известието, с което приложението казва на панела, че записите са се сменили. */
export const PANEL_RECORDS_CHANGED = "notifications/resources/list_changed";

/** Събитието от сървъра към приложението при нов, променен или изтрит запис. */
export const RECORDS_CHANGED_EVENT = "records-changed";

/** Състоянието на панела на един колега. */
export type PanelStatus =
  | { status: "none" }
  /** `key` се сменя при всяка нова сборка: приложението зарежда панела наново само тогава. */
  | { status: "ready"; key: string }
  /** Кодът не се събира. `message` е грешката като текст. */
  | { status: "error"; message: string };

export type ModuleSummary = {
  id: string;
  name: string;
  description: string;
};

export type ModulesResponse = { modules: ModuleSummary[] };

export type ModuleDetails = ModuleSummary & { panel: PanelStatus };

/** Една версия на колега (#64). Моментът е във формат ISO 8601. */
export type ModuleVersion = {
  version: number;
  /** Кратко описание на промяната. Първата версия няма. */
  summary: string | null;
  createdAt: string;
  /** Тази версия е текущата. */
  current: boolean;
};

/**
 * Отговорът на `GET /api/modules/:id/versions`, от най-новата версия. Версия се връща
 * с `POST /api/modules/:id/versions/:version/restore`.
 */
export type ModuleVersionsResponse = { versions: ModuleVersion[] };
