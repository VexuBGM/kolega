import type { ChatAsk, ChatColleague, ChatMessage } from "@kolega/shared";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { BUILDER } from "../builder/names.ts";
import type { Db } from "../db/client.ts";
import { chatMessages, modules } from "../db/schema.ts";
import { INTRO_MESSAGE } from "./kolega.ts";
import { withProposals } from "./proposals.ts";

type Row = typeof chatMessages.$inferSelect;

function toMessage(row: Row, colleagueName: string | null): ChatMessage {
  return {
    id: row.id,
    role: row.role,
    text: row.text,
    colleague:
      row.moduleId !== null && colleagueName !== null
        ? { id: row.moduleId, name: colleagueName }
        : row.buildId !== null && row.role === "assistant"
          ? BUILDER
          : null,
    ...(row.choices ? { choices: row.choices } : {}),
    ...(row.asks ? { asks: row.asks } : {}),
    ...(row.buildId !== null ? { buildId: row.buildId } : {}),
    ...(row.panelPreview !== null ? { panelPreview: row.panelPreview } : {}),
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Целият разговор на собственика по реда на писане, с името на колегата до всеки негов отговор.
 * `chat` е модулът на колега с отделния му чат (#67); без него е главният чат.
 */
export async function listMessages(
  db: Db,
  ownerId: string,
  chat: string | null = null,
): Promise<ChatMessage[]> {
  const rows = await db
    .select({ message: chatMessages, colleagueName: modules.name })
    .from(chatMessages)
    // Само модули на същия собственик: чужд колега не се вижда.
    .leftJoin(modules, and(eq(modules.id, chatMessages.moduleId), eq(modules.ownerId, ownerId)))
    .where(
      and(
        eq(chatMessages.ownerId, ownerId),
        chat === null ? isNull(chatMessages.chatModuleId) : eq(chatMessages.chatModuleId, chat),
      ),
    )
    .orderBy(asc(chatMessages.id));
  return withProposals(
    db,
    ownerId,
    rows.map((row) => toMessage(row.message, row.colleagueName)),
  );
}

/** Какво се знае за отговор освен текста: кой колега го е написал и какъв избор предлага. */
export type ReplyDetails = {
  colleague?: ChatColleague | null;
  choices?: string[];
  /** Отделният чат на колега, в който е съобщението. Без него е главният чат. */
  chat?: string | null;
  asks?: ChatAsk[];
  /** Съобщението е от разговора за строене на колега. */
  buildId?: number;
  /** Под съобщението има преглед на панела от строенето: ключът на сборката му. */
  panelPreview?: string;
};

export async function addMessage(
  db: Db,
  ownerId: string,
  role: ChatMessage["role"],
  text: string,
  details: ReplyDetails = {},
): Promise<ChatMessage> {
  const rows = await db
    .insert(chatMessages)
    .values({
      ownerId,
      role,
      text,
      moduleId: details.colleague?.id ?? null,
      choices: details.choices ?? null,
      chatModuleId: details.chat ?? null,
      asks: details.asks?.length ? details.asks : null,
      buildId: details.buildId ?? null,
      panelPreview: details.panelPreview ?? null,
    })
    .returning();
  return toMessage(rows[0] as Row, details.colleague?.name ?? null);
}

/**
 * Разговорът за показване. При празна база първо записва представянето на KOLEGA,
 * точно веднъж: заключването пази от две едновременни първи отваряния.
 */
export async function openChat(db: Db, ownerId: string): Promise<ChatMessage[]> {
  const existing = await listMessages(db, ownerId);
  if (existing.length > 0) {
    return existing;
  }
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`chat:${ownerId}`}))`);
    const current = await listMessages(tx, ownerId);
    if (current.length > 0) {
      return current;
    }
    return [await addMessage(tx, ownerId, "assistant", INTRO_MESSAGE)];
  });
}
