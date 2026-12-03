import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  type ChatColleague,
  type ChatMessage,
  type ColleagueDocumentsResponse,
  DOCUMENT_LIMITS,
  type DocumentInfo,
  type DocumentResponse,
  type DocumentsProcessingResponse,
  type DocumentUploadError,
  type DocumentUploadResponse,
} from "@kolega/shared";
import { and, desc, eq, isNotNull, isNull, lt, ne } from "drizzle-orm";
import { z } from "zod";
import { openBuild } from "../builder/builder.ts";
import { runAgent } from "../chat/agent.ts";
import { addMessage, listMessages } from "../chat/store.ts";
import type { Db } from "../db/client.ts";
import { chatMessages, documents } from "../db/schema.ts";
import { t } from "../i18n/bg.ts";
import type { ModelLayer } from "../models/layer.ts";
import { type CatalogueEntry, listCatalogue } from "../modules/store.ts";
import type { Embedder } from "./embeddings.ts";
import type { TextExtractor } from "./extract.ts";
import { checkUpload, formatOf, mimeOf } from "./formats.ts";
import { indexDocument } from "./search.ts";

type Row = typeof documents.$inferSelect;

/** Колко дни изтритият документ стои в кошчето. */
export const TRASH_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

const SUGGEST_TOOL = "give_document";

export type DocumentDeps = {
  db: Db;
  models: ModelLayer;
  /** Папката с файловете. */
  dir: string;
  extractor: TextExtractor;
  /** Embedding моделът за търсенето в големите документи (#70). Без него се търси само по думи. */
  embedder?: Embedder | null;
  now: () => Date;
};

export type UploadResult =
  | { ok: true; response: DocumentUploadResponse }
  | { ok: false; error: DocumentUploadError };

export type DocumentService = ReturnType<typeof createDocumentService>;

function info(row: Row, colleague: ChatColleague | null): DocumentInfo {
  return {
    id: row.id,
    name: row.name,
    status: row.status === "awaiting" ? "processing" : row.status,
    pageCount: row.pages?.length ?? null,
    colleague,
    createdAt: row.createdAt.toISOString(),
    deletedAt: row.deletedAt?.toISOString() ?? null,
  };
}

/**
 * Документите: качване, въпросите около него в чата, обработката на заден план,
 * кошчето. Всеки документ е на точно един колега.
 */
export function createDocumentService(deps: DocumentDeps) {
  const { db } = deps;
  /** Обработките, които още вървят. */
  const running = new Set<Promise<void>>();

  const fileOf = (id: string) => join(deps.dir, id);

  async function colleagueOf(ownerId: string, moduleId: string | null) {
    if (moduleId === null) {
      return null;
    }
    const entry = (await listCatalogue(db, ownerId)).find((item) => item.moduleId === moduleId);
    return entry ? { id: entry.moduleId, name: entry.name } : null;
  }

  /** Съобщение в чата, в който е даден документът: главният или отделният чат на колега. */
  async function say(
    place: { ownerId: string; chat: string | null },
    text: string,
    colleague: ChatColleague | null,
    choices?: string[],
  ) {
    return addMessage(db, place.ownerId, "assistant", text, {
      colleague,
      chat: place.chat,
      ...(choices ? { choices } : {}),
    });
  }

  async function update(id: string, values: Partial<Row>) {
    const [row] = await db.update(documents).set(values).where(eq(documents.id, id)).returning();
    return row as Row;
  }

  /** Последният документ в чата, който чака избор от потребителя. */
  async function awaiting(ownerId: string, chat: string | null): Promise<Row | undefined> {
    const [row] = await db
      .select()
      .from(documents)
      .where(
        and(
          eq(documents.ownerId, ownerId),
          eq(documents.status, "awaiting"),
          isNull(documents.deletedAt),
          chat === null ? isNull(documents.chat) : eq(documents.chat, chat),
        ),
      )
      .orderBy(desc(documents.createdAt))
      .limit(1);
    return row;
  }

  /** Маха документ, който не е станал на никого: ред и файл. */
  async function discard(row: Row) {
    await db.delete(documents).where(eq(documents.id, row.id));
    await rm(fileOf(row.id), { force: true });
  }

  /**
   * Обработката на заден план: текстът и частите за търсенето. Колегата (или строителят
   * за документ от строене) казва в чата, когато е готов или не е успял.
   */
  function process(row: Row, colleague: ChatColleague | null) {
    const job = (async () => {
      try {
        const pages = await deps.extractor({
          path: fileOf(row.id),
          name: row.name,
          format: row.format,
        });
        if (pages.length > DOCUMENT_LIMITS.maxPages) {
          await update(row.id, { status: "failed" });
          await say(row, t.documents.tooManyPages(row.name), colleague);
          return;
        }
        await indexDocument(db, deps.embedder ?? null, row, pages);
        await update(row.id, { status: "ready", pages });
        await say(
          row,
          row.buildId ? t.documents.readyForBuild(row.name) : t.documents.ready(row.name),
          colleague,
        );
      } catch (error) {
        console.error(`Документът „${row.name}“ не можа да се обработи:`, error);
        await update(row.id, { status: "failed" }).catch(() => {});
        await say(row, t.documents.failed(row.name), colleague).catch(() => {});
      }
    })();
    running.add(job);
    void job.finally(() => running.delete(job));
  }

  /** Дава документа на колегата: проверява за същото съдържание и същото име. */
  async function give(row: Row, colleague: ChatColleague): Promise<ChatMessage> {
    const others = await db
      .select()
      .from(documents)
      .where(
        and(
          eq(documents.ownerId, row.ownerId),
          eq(documents.moduleId, colleague.id),
          isNull(documents.deletedAt),
          ne(documents.status, "awaiting"),
          ne(documents.id, row.id),
        ),
      );
    if (others.some((other) => other.sha256 === row.sha256)) {
      await discard(row);
      return say(row, t.documents.alreadyUploaded(row.name), colleague);
    }
    const sameName = others.find((other) => other.name === row.name);
    if (sameName) {
      await update(row.id, { moduleId: colleague.id, replaces: sameName.id });
      return say(row, t.documents.sameName(row.name), colleague, [
        t.documents.replace,
        t.documents.keepOld,
      ]);
    }
    const started = await update(row.id, { moduleId: colleague.id, status: "processing" });
    const message = await say(row, t.documents.received(row.name), colleague);
    process(started, colleague);
    return message;
  }

  /**
   * Отговорът на един въпрос за документ. `null`: съобщението не е такъв отговор.
   * Колегата от въпроса е в кошчето: въпросът се задава пак с колегите, които ги има (#189).
   */
  async function answerOne(
    ownerId: string,
    text: string,
    chat: string | null,
  ): Promise<ChatMessage[] | null> {
    const pending = await awaiting(ownerId, chat);
    if (!pending) {
      return null;
    }
    // Отговор е само избор от бутоните под последния въпрос, на който потребителят още не е
    // отговорил. Съобщение като „готов“ може да дойде след въпроса и не пречи (#188).
    const history = await listMessages(db, ownerId, chat);
    const at = history.findLastIndex((message) => message.role === "assistant" && message.choices);
    const question = history[at];
    const userAfter = history.slice(at + 1).filter((message) => message.role === "user");
    if (at < 0 || userAfter.length > 1 || !question?.choices?.includes(text)) {
      return null;
    }
    // Бутонът трябва да е на въпроса за този документ, не на друг (на строителя или на
    // KOLEGA кой колега да поеме).
    const asked =
      pending.moduleId === null
        ? [null, ...question.choices].map((name) => t.documents.whichColleague(pending.name, name))
        : [t.documents.sameName(pending.name)];
    if (!asked.includes(question.text)) {
      return null;
    }

    if (pending.moduleId === null) {
      const entry = (await listCatalogue(db, ownerId)).find((item) => item.name === text);
      return entry
        ? [await give(pending, { id: entry.moduleId, name: entry.name })]
        : askAgain(ownerId, chat);
    }
    const colleague = await colleagueOf(ownerId, pending.moduleId);
    if (!colleague) {
      return askAgain(ownerId, chat);
    }
    if (text === t.documents.keepOld) {
      await discard(pending);
      return [await say(pending, t.documents.keptOld(pending.name), colleague)];
    }
    if (text !== t.documents.replace) {
      return null;
    }
    if (pending.replaces) {
      await update(pending.replaces, { deletedAt: deps.now() });
    }
    const started = await update(pending.id, { status: "processing", replaces: null });
    const message = await say(pending, t.documents.replaced(pending.name), colleague);
    process(started, colleague);
    return [message];
  }

  /**
   * Задава пак въпроса за последния документ в чата, който чака избор: при „Нов разговор“
   * (#182) и след отговор за друг документ (#188). Връща съобщенията, които е казал.
   *
   * Колегата на документа е в кошчето: KOLEGA пита на кой друг колега да го даде.
   * Колеги вече няма: документът се маха, както при качване без колеги (#189).
   */
  async function askAgain(ownerId: string, chat: string | null = null): Promise<ChatMessage[]> {
    const said: ChatMessage[] = [];
    for (;;) {
      const pending = await awaiting(ownerId, chat);
      if (!pending) {
        return said;
      }
      const colleague =
        pending.moduleId === null ? null : await colleagueOf(ownerId, pending.moduleId);
      if (colleague) {
        said.push(
          await say(pending, t.documents.sameName(pending.name), colleague, [
            t.documents.replace,
            t.documents.keepOld,
          ]),
        );
        return said;
      }
      const choices = (await listCatalogue(db, ownerId)).map((entry) => entry.name);
      if (choices.length > 0) {
        if (pending.moduleId !== null) {
          await update(pending.id, { moduleId: null, replaces: null });
        }
        said.push(
          await say(pending, t.documents.whichColleague(pending.name, null), null, choices),
        );
        return said;
      }
      await discard(pending);
      said.push(await say(pending, t.documents.noColleagues(pending.name), null));
    }
  }

  /** Кой колега подхожда на документа по името му, според модела на KOLEGA. */
  async function suggest(name: string, catalogue: CatalogueEntry[]): Promise<string | null> {
    const names = catalogue.map((entry) => entry.name) as [string, ...string[]];
    try {
      const reply = await runAgent({
        model: deps.models.modelFor("kolega"),
        instructions: t.documents.suggestInstructions(catalogue),
        messages: [{ role: "user", content: name }],
        tools: {
          [SUGGEST_TOOL]: {
            description: t.documents.suggestTool,
            inputSchema: z.strictObject({ colleague: z.enum(names) }),
            final: true,
            execute: async () => ({ ok: true }),
          },
        },
        maxSteps: 2,
      });
      return (reply.final?.input as { colleague: string } | undefined)?.colleague ?? null;
    } catch (error) {
      console.error("KOLEGA не успя да предложи колега за документа:", error);
      return null;
    }
  }

  return {
    embedder: deps.embedder ?? null,

    async upload(
      ownerId: string,
      input: {
        name: string;
        bytes: Uint8Array;
        colleagueId: string | null;
        /** Отделният чат на колега, от който е качен. Там документът е само негов. */
        chat?: string | null;
      },
    ): Promise<UploadResult> {
      const place = { ownerId, chat: input.chat ?? null };
      const refused = checkUpload(input.name, input.bytes);
      if (refused) {
        return { ok: false, error: refused };
      }
      const catalogue = await listCatalogue(db, ownerId);
      const colleagueId = place.chat ?? input.colleagueId;
      const target =
        colleagueId === null ? null : catalogue.find((entry) => entry.moduleId === colleagueId);
      if (target === undefined) {
        return { ok: false, error: "unknown-colleague" };
      }

      // Докато строителят пише спецификацията, документ от главния чат е за новия колега (#70).
      const build =
        target === null && place.chat === null ? await openBuild(db, ownerId) : undefined;
      const buildId = build?.state === "open" ? build.id : null;

      const id = randomUUID();
      await mkdir(deps.dir, { recursive: true });
      await writeFile(fileOf(id), input.bytes);
      const [row] = await db
        .insert(documents)
        .values({
          id,
          ownerId,
          moduleId: null,
          name: input.name,
          format: formatOf(input.name) as string,
          size: input.bytes.byteLength,
          sha256: createHash("sha256").update(input.bytes).digest("hex"),
          status: "awaiting",
          chat: place.chat,
          buildId,
        })
        .returning();
      const created = row as Row;
      const messages = [
        await addMessage(db, ownerId, "user", t.documents.attached(input.name), {
          chat: place.chat,
          ...(buildId === null ? {} : { buildId }),
        }),
      ];

      if (buildId !== null) {
        const started = await update(id, { status: "processing" });
        messages.push(await say(created, t.documents.receivedForBuild(input.name), null));
        process(started, null);
        return { ok: true, response: { messages, document: info(started, null) } };
      }

      if (target === null) {
        if (catalogue.length === 0) {
          await discard(created);
          messages.push(await say(place, t.documents.noColleagues(input.name), null));
          return { ok: true, response: { messages, document: null } };
        }
        const suggested = await suggest(input.name, catalogue);
        const choices = catalogue.map((entry) => entry.name);
        const ordered = suggested
          ? [suggested, ...choices.filter((name) => name !== suggested)]
          : choices;
        messages.push(
          await say(place, t.documents.whichColleague(input.name, suggested), null, ordered),
        );
        return { ok: true, response: { messages, document: info(created, null) } };
      }

      const colleague = { id: target.moduleId, name: target.name };
      messages.push(await give(created, colleague));
      const [current] = await db.select().from(documents).where(eq(documents.id, id));
      return {
        ok: true,
        response: { messages, document: current ? info(current, colleague) : null },
      };
    },

    /**
     * Отговорът на потребителя на въпрос за документ (бутон под въпроса): на кой колега
     * да го даде или да замени ли стария. Връща отговора в чата или `null`, ако
     * съобщението не е такъв отговор и чатът продължава както обикновено.
     */
    async answer(
      ownerId: string,
      text: string,
      chat: string | null = null,
    ): Promise<ChatMessage[] | null> {
      const said = await answerOne(ownerId, text, chat);
      const reply = said?.at(-1);
      if (!said || !reply) {
        return null;
      }
      // Ако и друг документ чака избор, въпросът за него идва веднага след отговора (#188).
      // Докато този още чака „Замени“ или „Остави стария“, следващият не се пита.
      return reply.choices ? said : [...said, ...(await askAgain(ownerId, chat))];
    },

    askAgain,

    /** Документите на колега и кошчето му. Документите от кошчето над 30 дни се трият тук. */
    async list(ownerId: string, moduleId: string): Promise<ColleagueDocumentsResponse | null> {
      const colleague = await colleagueOf(ownerId, moduleId);
      if (!colleague) {
        return null;
      }
      const expired = await db
        .delete(documents)
        .where(
          and(
            eq(documents.ownerId, ownerId),
            isNotNull(documents.deletedAt),
            lt(documents.deletedAt, new Date(deps.now().getTime() - TRASH_DAYS * DAY_MS)),
          ),
        )
        .returning({ id: documents.id });
      await Promise.all(expired.map((row) => rm(fileOf(row.id), { force: true })));

      const rows = await db
        .select()
        .from(documents)
        .where(
          and(
            eq(documents.ownerId, ownerId),
            eq(documents.moduleId, moduleId),
            ne(documents.status, "awaiting"),
          ),
        )
        .orderBy(desc(documents.createdAt));
      return {
        colleague,
        documents: rows.filter((row) => !row.deletedAt).map((row) => info(row, colleague)),
        trash: rows.filter((row) => row.deletedAt).map((row) => info(row, colleague)),
      };
    },

    async get(ownerId: string, id: string): Promise<DocumentResponse | null> {
      const [row] = await db
        .select()
        .from(documents)
        .where(and(eq(documents.ownerId, ownerId), eq(documents.id, id)));
      if (!row) {
        return null;
      }
      return {
        document: info(row, await colleagueOf(ownerId, row.moduleId)),
        pages: row.pages ?? [],
      };
    },

    async file(ownerId: string, id: string) {
      const [row] = await db
        .select()
        .from(documents)
        .where(and(eq(documents.ownerId, ownerId), eq(documents.id, id)));
      if (!row) {
        return null;
      }
      return { name: row.name, mime: mimeOf(row.format), bytes: await readFile(fileOf(row.id)) };
    },

    /** Слага документа в кошчето: колегата спира да го вижда веднага. */
    async remove(ownerId: string, id: string): Promise<boolean> {
      const rows = await db
        .update(documents)
        .set({ deletedAt: deps.now() })
        .where(and(eq(documents.ownerId, ownerId), eq(documents.id, id)))
        .returning({ id: documents.id });
      return rows.length > 0;
    },

    async restore(ownerId: string, id: string): Promise<boolean> {
      const rows = await db
        .update(documents)
        .set({ deletedAt: null })
        .where(and(eq(documents.ownerId, ownerId), eq(documents.id, id)))
        .returning({ id: documents.id });
      return rows.length > 0;
    },

    /**
     * Колко документа още се обработват и кое е последното съобщение в чата: така
     * приложението знае кога да покаже, че документът е готов.
     */
    async processing(
      ownerId: string,
      chat: string | null = null,
    ): Promise<DocumentsProcessingResponse> {
      const rows = await db
        .select({ id: documents.id })
        .from(documents)
        .where(
          and(
            eq(documents.ownerId, ownerId),
            eq(documents.status, "processing"),
            isNull(documents.deletedAt),
          ),
        );
      const [last] = await db
        .select({ id: chatMessages.id })
        .from(chatMessages)
        .where(
          and(
            eq(chatMessages.ownerId, ownerId),
            chat === null ? isNull(chatMessages.chatModuleId) : eq(chatMessages.chatModuleId, chat),
          ),
        )
        .orderBy(desc(chatMessages.id))
        .limit(1);
      return { count: rows.length, lastMessageId: last?.id ?? null };
    },

    /** Трие завинаги файловете на документи (колегата им е изтрит завинаги). */
    async removeFiles(ids: string[]): Promise<void> {
      await Promise.all(ids.map((id) => rm(fileOf(id), { force: true })));
    },

    /** Подновява обработките, прекъснати от спиране на сървъра. */
    async resume(): Promise<void> {
      const rows = await db.select().from(documents).where(eq(documents.status, "processing"));
      for (const row of rows) {
        if (row.moduleId === null && row.buildId !== null) {
          process(row, null);
          continue;
        }
        const colleague = await colleagueOf(row.ownerId, row.moduleId);
        if (colleague) {
          process(row, colleague);
        }
      }
    },

    /** Чака да свършат всички обработки (за тестовете и при спиране). */
    async idle(): Promise<void> {
      while (running.size > 0) {
        await Promise.allSettled([...running]);
      }
    },
  };
}
