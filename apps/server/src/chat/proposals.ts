import type { ChatMessage, ChatProposal } from "@kolega/shared";
import { and, eq, inArray, isNotNull, isNull, ne } from "drizzle-orm";
import { z } from "zod";
import { openDataEntry } from "../data/entry.ts";
import type { Db } from "../db/client.ts";
import { chatMessages, modules, proposals } from "../db/schema.ts";
import { t } from "../i18n/bg.ts";
import type { CatalogueEntry } from "../modules/store.ts";
import type { AgentTool } from "./agent.ts";

/**
 * Предложения между колегите (#66). Колега не пише в чужди данни: предлага запис,
 * потребителят го вижда като карта и го приема или отказва. При приемане записът
 * влиза при собственика направо през входа за данните, без да се вика модел.
 */

/** С този tool колега предлага запис на друг колега. */
export const PROPOSE_TOOL = "propose_record";

type Row = typeof proposals.$inferSelect;
type Scope = { ownerId: string; moduleId: string };

/** Името на всеки модул на собственика, за да се покаже кой на кого предлага. */
async function moduleNames(db: Db, ownerId: string): Promise<Map<string, string>> {
  const rows = await db
    .select({ id: modules.id, name: modules.name })
    .from(modules)
    .where(eq(modules.ownerId, ownerId));
  return new Map(rows.map((row) => [row.id, row.name]));
}

function toProposal(row: Row, names: Map<string, string>): ChatProposal {
  return {
    id: row.id,
    from: names.get(row.fromModuleId) ?? "",
    to: names.get(row.toModuleId) ?? "",
    type: row.type,
    fields: row.fields,
    status: row.status,
  };
}

/** Кратко описание на предложения запис: „събитие: дата 2026-12-03, час 18:00“. */
export function describeProposal(proposal: { type: string; fields: Record<string, unknown> }) {
  const fields = Object.entries(proposal.fields).map(([name, value]) => `${name} ${value}`);
  return fields.length > 0 ? `${proposal.type}: ${fields.join(", ")}` : proposal.type;
}

/**
 * Предложенията в един ход: tool-ът за предлагане и закачането им за отговора,
 * за да остане картата в историята на чата.
 */
export function createProposals(options: { db: Db; ownerId: string; catalogue: CatalogueEntry[] }) {
  const { db, ownerId, catalogue } = options;
  /** Направените в хода предложения, които още не са закачени за съобщение. */
  const made: number[] = [];

  function othersOf(asker: CatalogueEntry) {
    return catalogue.filter((entry) => entry.moduleId !== asker.moduleId);
  }

  return {
    /** Какво се добавя към инструкциите на колегата. Празно, ако няма на кого да предлага. */
    instructions(asker: CatalogueEntry): string {
      return othersOf(asker).length > 0 ? t.proposal.instructions : "";
    },

    tools(asker: CatalogueEntry): Record<string, AgentTool> {
      const others = othersOf(asker);
      if (others.length === 0) {
        return {};
      }
      const propose: AgentTool = {
        description: t.proposal.tool,
        inputSchema: z.strictObject({
          colleague: z.enum(others.map((entry) => entry.name) as [string, ...string[]]),
          type: z.string().min(1),
          fields: z.record(z.string(), z.unknown()),
        }),
        // Полетата зависят от типа запис на собственика: проверката е при създаването.
        strict: false,
        execute: async (input: {
          colleague: string;
          type: string;
          fields: Record<string, unknown>;
        }) => {
          const target = others.find((entry) => entry.name === input.colleague) as CatalogueEntry;
          const entry = await openDataEntry(db, { ownerId, moduleId: target.moduleId });
          // Неподходящото предложение се отказва веднага: грешката стига до колегата.
          await entry.validate({ type: input.type, fields: input.fields });
          const [row] = await db
            .insert(proposals)
            .values({
              ownerId,
              fromModuleId: asker.moduleId,
              toModuleId: target.moduleId,
              type: input.type,
              fields: input.fields,
            })
            .returning({ id: proposals.id });
          made.push((row as { id: number }).id);
          return { proposed: true, note: t.proposal.created(target.name) };
        },
      };
      return { [PROPOSE_TOOL]: propose };
    },

    /** Закача направените в хода предложения за записания отговор и ги слага в него. */
    async attach(message: ChatMessage): Promise<ChatMessage> {
      if (made.length === 0) {
        return message;
      }
      const rows = await db
        .update(proposals)
        .set({ messageId: message.id })
        .where(and(eq(proposals.ownerId, ownerId), inArray(proposals.id, made)))
        .returning();
      made.length = 0;
      const names = await moduleNames(db, ownerId);
      message.proposals = rows.sort((a, b) => a.id - b.id).map((row) => toProposal(row, names));
      return message;
    },
  };
}

/** Слага във всяко съобщение предложенията, направени в него. */
export async function withProposals(
  db: Db,
  ownerId: string,
  messages: ChatMessage[],
): Promise<ChatMessage[]> {
  const rows = await db
    .select()
    .from(proposals)
    .where(and(eq(proposals.ownerId, ownerId), isNotNull(proposals.messageId)))
    .orderBy(proposals.id);
  if (rows.length === 0) {
    return messages;
  }
  const names = await moduleNames(db, ownerId);
  const byMessage = Map.groupBy(rows, (row) => row.messageId as number);
  return messages.map((message) => {
    const own = byMessage.get(message.id);
    return own ? { ...message, proposals: own.map((row) => toProposal(row, names)) } : message;
  });
}

/**
 * Какво трябва да научи предложилият колега, когато е активен: съдбата на предложенията му,
 * за които още не знае. `seen` отбелязва, че ги е видял, и те не се казват втори път.
 */
export async function proposalNews(db: Db, scope: Scope) {
  const rows = await db
    .select()
    .from(proposals)
    .where(
      and(
        eq(proposals.ownerId, scope.ownerId),
        eq(proposals.fromModuleId, scope.moduleId),
        ne(proposals.status, "pending"),
        isNull(proposals.notifiedAt),
      ),
    )
    .orderBy(proposals.id);
  if (rows.length === 0) {
    return { instructions: "", seen: async () => {} };
  }
  const names = await moduleNames(db, scope.ownerId);
  const lines = rows.map((row) =>
    t.proposal.news(
      describeProposal(row),
      names.get(row.toModuleId) ?? "",
      row.status === "accepted",
    ),
  );
  return {
    instructions: [t.proposal.newsHeading, ...lines].join("\n"),
    seen: async () => {
      await db
        .update(proposals)
        .set({ notifiedAt: new Date() })
        .where(
          inArray(
            proposals.id,
            rows.map((row) => row.id),
          ),
        );
    },
  };
}

/**
 * „Нов разговор“ (#181): чакащите предложения от стария разговор в чата минават в новия.
 * За всяко старо съобщение с чакащи предложения има ново кратко съобщение и картите се
 * закачат за него. Решените предложения остават в стария разговор. В главния чат
 * съобщението е от KOLEGA: иначе на следващото съобщение би отговорил предложилият колега.
 */
export async function carryPendingProposals(db: Db, ownerId: string, chat: string | null) {
  const rows = await db
    .select({ id: proposals.id, messageId: proposals.messageId, moduleId: chatMessages.moduleId })
    .from(proposals)
    .innerJoin(chatMessages, eq(chatMessages.id, proposals.messageId))
    .where(
      and(
        eq(proposals.ownerId, ownerId),
        eq(proposals.status, "pending"),
        chat === null ? isNull(chatMessages.chatModuleId) : eq(chatMessages.chatModuleId, chat),
      ),
    )
    .orderBy(proposals.id);
  const byMessage = Map.groupBy(rows, (row) => row.messageId as number);
  for (const group of byMessage.values()) {
    const [message] = await db
      .insert(chatMessages)
      .values({
        ownerId,
        role: "assistant",
        text: t.proposal.stillPending(group.length),
        moduleId: chat === null ? null : (group[0]?.moduleId ?? null),
        chatModuleId: chat,
      })
      .returning({ id: chatMessages.id });
    await db
      .update(proposals)
      .set({ messageId: (message as { id: number }).id })
      .where(
        inArray(
          proposals.id,
          group.map((row) => row.id),
        ),
      );
  }
}

export class ProposalError extends Error {
  readonly code: "not_found" | "decided";

  constructor(code: "not_found" | "decided") {
    super(code === "not_found" ? "Няма такова предложение." : "Предложението вече е решено.");
    this.name = "ProposalError";
    this.code = code;
  }
}

/**
 * Решението на потребителя. Предложението минава от „чака“ към решено само веднъж, затова
 * не може да се приеме два пъти. При „Приеми“ записът се добавя при собственика през входа
 * за данните с автор „прието предложение“; ако не мине проверката по типа, предложението
 * остава да чака. Тук никога не се вика модел.
 */
export async function decideProposal(
  db: Db,
  ownerId: string,
  id: number,
  decision: "accept" | "decline",
): Promise<ChatProposal> {
  const mine = and(eq(proposals.ownerId, ownerId), eq(proposals.id, id));
  const [claimed] = await db
    .update(proposals)
    .set({ status: decision === "accept" ? "accepted" : "declined", decidedAt: new Date() })
    .where(and(mine, eq(proposals.status, "pending"), isNotNull(proposals.messageId)))
    .returning();
  if (!claimed) {
    const [existing] = await db
      .select({ id: proposals.id })
      .from(proposals)
      .where(and(mine, isNotNull(proposals.messageId)));
    throw new ProposalError(existing ? "decided" : "not_found");
  }

  let row = claimed;
  if (decision === "accept") {
    try {
      const entry = await openDataEntry(db, { ownerId, moduleId: claimed.toModuleId });
      const record = await entry.add({ type: claimed.type, fields: claimed.fields }, "proposal");
      const [updated] = await db
        .update(proposals)
        .set({ recordId: record.id })
        .where(mine)
        .returning();
      row = updated ?? claimed;
    } catch (error) {
      // Записът не е минал (например типът е сменен): предложението пак чака.
      await db.update(proposals).set({ status: "pending", decidedAt: null }).where(mine);
      throw error;
    }
  }
  return toProposal(row, await moduleNames(db, ownerId));
}
