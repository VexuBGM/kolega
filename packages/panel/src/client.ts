import {
  PANEL_COLOR_TOKENS,
  PANEL_FONT_TOKENS,
  PANEL_RECORDS_CHANGED,
  PANEL_TOKENS_KEY,
  type PanelIssue,
  type PanelToolName,
  type PanelToolResponse,
} from "@kolega/shared";
import { App } from "@modelcontextprotocol/ext-apps";

/**
 * Връзката на панела с приложението: JSON-RPC през `postMessage` по MCP Apps.
 * Това е единственият изход на кода в панела. Мрежа, storage и DOM на приложението няма.
 */

/** Отказано действие: какво не е наред, с грешните полета, ако е запис. */
export class PanelError extends Error {
  readonly issues: PanelIssue[];

  constructor(message: string, issues: PanelIssue[] = []) {
    super(message);
    this.name = "PanelError";
    this.issues = issues;
  }
}

const app = new App({ name: "kolega-panel", version: "1" }, {}, { autoResize: false });
let connected: Promise<void> | undefined;

const listeners = new Set<() => void>();
let revision = 0;

/** Казва на всички, които показват записи, да ги вземат наново. */
export function invalidateRecords() {
  revision += 1;
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeToRecords(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Расте при всяка промяна на записите. */
export const recordsRevision = () => revision;

const TOKEN_NAMES: readonly string[] = [...PANEL_COLOR_TOKENS, ...PANEL_FONT_TOKENS];

/** Слага tokens и темата на приложението върху документа на панела. */
function applyHostContext(context: Record<string, unknown> | undefined) {
  const root = document.documentElement;
  if (context?.theme === "light" || context?.theme === "dark") {
    root.style.colorScheme = context.theme;
  }
  const tokens = context?.[PANEL_TOKENS_KEY];
  if (typeof tokens !== "object" || tokens === null) {
    return;
  }
  for (const name of TOKEN_NAMES) {
    const value = (tokens as Record<string, unknown>)[name];
    if (typeof value === "string" && value !== "") {
      root.style.setProperty(name, value);
    } else {
      root.style.removeProperty(name);
    }
  }
}

/** Свързва панела с приложението. Вика се веднъж, преди панелът да се нарисува. */
export function connectPanel(): Promise<void> {
  connected ??= (async () => {
    app.onhostcontextchanged = () => applyHostContext(app.getHostContext());
    app.setNotificationHandler(PANEL_RECORDS_CHANGED, () => invalidateRecords());
    await app.connect();
    applyHostContext(app.getHostContext());
  })();
  return connected;
}

function isToolResponse(value: unknown): value is PanelToolResponse {
  return typeof value === "object" && value !== null && "ok" in value;
}

/** Иска действие от общия вход. При отказ хвърля `PanelError`. */
export async function callTool<Result>(
  name: PanelToolName,
  args: Record<string, unknown>,
): Promise<Result> {
  await connectPanel();
  const reply = await app.callServerTool({ name, arguments: args });
  const response = reply.structuredContent;
  if (!isToolResponse(response)) {
    throw new PanelError("Приложението не отговори на панела.");
  }
  if (!response.ok) {
    throw new PanelError(response.error.message, response.error.issues);
  }
  return response.result as Result;
}
