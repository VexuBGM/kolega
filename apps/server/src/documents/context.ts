import type { SystemModelMessage } from "ai";
import { and, asc, inArray } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { documents } from "../db/schema.ts";
import { t } from "../i18n/bg.ts";
import { type DocumentScope, scopeWhere } from "./search.ts";

/** Докато документите на колегата общо са под толкова tokens, влизат цели в контекста. */
export const WHOLE_DOCUMENTS_TOKENS = 50_000;

/** Груба оценка: на кирилица един token е около 3 знака. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3);
}

export type DocumentContext = {
  /** Частта от инструкциите за документите, или `null`, ако няма такива. */
  text: string | null;
  /** Документите са над границата: в контекста е само списъкът, а колегата търси с tools. */
  search: boolean;
};

/**
 * Документите в контекста (#70). Докато готовите документи общо са под границата, влизат
 * цели; над нея в контекста е само списъкът им. Чуждите документи (на друг колега или
 * друг собственик) и изтритите не влизат никога.
 */
export async function documentContext(db: Db, scope: DocumentScope): Promise<DocumentContext> {
  const rows = await db
    .select({
      id: documents.id,
      name: documents.name,
      status: documents.status,
      pages: documents.pages,
    })
    .from(documents)
    .where(and(scopeWhere(scope), inArray(documents.status, ["processing", "ready"])))
    .orderBy(asc(documents.createdAt), asc(documents.id));
  if (rows.length === 0) {
    return { text: null, search: false };
  }
  const processing = rows.filter((row) => row.status === "processing").map((row) => row.name);
  const ready = rows
    .filter((row) => row.status === "ready")
    .map((row) => ({ id: row.id, name: row.name, pages: row.pages ?? [] }));
  const tokens = ready.reduce((sum, row) => sum + estimateTokens(row.pages.join("\n")), 0);
  const search = tokens > WHOLE_DOCUMENTS_TOKENS;
  return {
    text: t.documents.context({
      whole: search ? [] : ready,
      listed: search
        ? ready.map((row) => ({ id: row.id, name: row.name, pageCount: row.pages.length }))
        : [],
      processing,
    }),
    search,
  };
}

/**
 * Инструкциите на колегата с документите му. Документите са отделна част, отбелязана
 * за prompt caching: доставчик, който не го поддържа, просто пропуска отбелязването.
 */
export function withDocuments(
  instructions: string,
  context: string | null,
): string | SystemModelMessage[] {
  if (context === null) {
    return instructions;
  }
  return [
    { role: "system", content: instructions },
    {
      role: "system",
      content: context,
      providerOptions: { anthropic: { cacheControl: { type: "ephemeral" } } },
    },
  ];
}
