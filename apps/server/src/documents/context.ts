import type { SystemModelMessage } from "ai";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { documents } from "../db/schema.ts";
import { t } from "../i18n/bg.ts";

/** Докато документите на колегата общо са под толкова tokens, влизат цели в контекста. */
export const WHOLE_DOCUMENTS_TOKENS = 50_000;

/** Груба оценка: на кирилица един token е около 3 знака. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3);
}

/**
 * Частта от инструкциите на колегата за неговите документи, или `null`, ако няма такива.
 * Готовите влизат цели, по реда на качване, докато не надхвърлят границата. Чуждите
 * документи (на друг колега или друг собственик) и изтритите не влизат никога.
 */
export async function documentContext(
  db: Db,
  scope: { ownerId: string; moduleId: string },
): Promise<string | null> {
  const rows = await db
    .select({
      id: documents.id,
      name: documents.name,
      status: documents.status,
      pages: documents.pages,
    })
    .from(documents)
    .where(
      and(
        eq(documents.ownerId, scope.ownerId),
        eq(documents.moduleId, scope.moduleId),
        isNull(documents.deletedAt),
        inArray(documents.status, ["processing", "ready"]),
      ),
    )
    .orderBy(asc(documents.createdAt), asc(documents.id));
  if (rows.length === 0) {
    return null;
  }
  const whole: { id: string; name: string; pages: string[] }[] = [];
  const processing: string[] = [];
  const tooBig: string[] = [];
  let tokens = 0;
  for (const row of rows) {
    if (row.status === "processing") {
      processing.push(row.name);
      continue;
    }
    const pages = row.pages ?? [];
    const size = estimateTokens(pages.join("\n"));
    if (tokens + size > WHOLE_DOCUMENTS_TOKENS) {
      tooBig.push(row.name);
      continue;
    }
    tokens += size;
    whole.push({ id: row.id, name: row.name, pages });
  }
  return t.documents.context({ whole, processing, tooBig });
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
