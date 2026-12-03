import type { ChatAsk, ChatColleague, ChatMessage } from "@kolega/shared";
import { and, asc, eq, gt, isNull, max, sql } from "drizzle-orm";
import { BUILDER } from "../builder/names.ts";
import type { Db } from "../db/client.ts";
import { chatMessages, chatStarts, modules } from "../db/schema.ts";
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

/** Ключът на чата в `chat_starts`: празен текст е главният чат. */
const startKey = (chat: string | null) => chat ?? "";

/** Откъде започва текущият разговор в чата (#180). `null`: чатът не е започван наново. */
async function startOf(db: Db, ownerId: string, chat: string | null): Promise<number | null> {
  const [row] = await db
    .select({ after: chatStarts.afterMessageId })
    .from(chatStarts)
    .where(and(eq(chatStarts.ownerId, ownerId), eq(chatStarts.chat, startKey(chat))));
  return row?.after ?? null;
}

async function selectMessages(db: Db, ownerId: string, where: ReturnType<typeof and>) {
  const rows = await db
    .select({ message: chatMessages, colleagueName: modules.name })
    .from(chatMessages)
    // Само модули на същия собственик: чужд колега не се вижда.
    .leftJoin(modules, and(eq(modules.id, chatMessages.moduleId), eq(modules.ownerId, ownerId)))
    .where(and(eq(chatMessages.ownerId, ownerId), where))
    .orderBy(asc(chatMessages.id));
  return withProposals(
    db,
    ownerId,
    rows.map((row) => toMessage(row.message, row.colleagueName)),
  );
}

/**
 * Текущият разговор на собственика по реда на писане, с името на колегата до всеки негов отговор.
 * `chat` е модулът на колега с отделния му чат (#67); без него е главният чат. Съобщенията
 * отпреди „Нов разговор“ (#180) не влизат.
 */
export async function listMessages(
  db: Db,
  ownerId: string,
  chat: string | null = null,
): Promise<ChatMessage[]> {
  const after = await startOf(db, ownerId, chat);
  return selectMessages(
    db,
    ownerId,
    and(
      chat === null ? isNull(chatMessages.chatModuleId) : eq(chatMessages.chatModuleId, chat),
      after === null ? undefined : gt(chatMessages.id, after),
    ),
  );
}

/**
 * Целият разговор за едно строене, и отпреди „Нов разговор“: строителят продължава
 * черновата от там, докъдето е стигнал.
 */
export function listBuildMessages(db: Db, ownerId: string, buildId: number) {
  return selectMessages(db, ownerId, eq(chatMessages.buildId, buildId));
}

/**
 * „Нов разговор“ (#180): чатът започва празен. Старите съобщения остават в базата, но вече
 * не се показват и не отиват към модела. Паметта, записите и черновите не се пипат.
 */
export async function startNewChat(db: Db, ownerId: string, chat: string | null): Promise<void> {
  const [last] = await db
    .select({ id: max(chatMessages.id) })
    .from(chatMessages)
    .where(eq(chatMessages.ownerId, ownerId));
  const after = last?.id ?? 0;
  await db
    .insert(chatStarts)
    .values({ ownerId, chat: startKey(chat), afterMessageId: after })
    .onConflictDoUpdate({
      target: [chatStarts.ownerId, chatStarts.chat],
      set: { afterMessageId: after, createdAt: new Date() },
    });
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
  // След „Нов разговор“ чатът е празен: представянето е само за първото отваряне.
  if (existing.length > 0 || (await startOf(db, ownerId, null)) !== null) {
    return existing;
  }
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`chat:${ownerId}`}))`);
    const current = await listMessages(tx, ownerId);
    if (current.length > 0 || (await startOf(tx, ownerId, null)) !== null) {
      return current;
    }
    return [await addMessage(tx, ownerId, "assistant", INTRO_MESSAGE)];
  });
}
