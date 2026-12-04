import { and, asc, desc, eq, inArray, isNotNull, isNull, type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import type { AgentTool } from "../chat/agent.ts";
import type { Db } from "../db/client.ts";
import { documentChunks, documents } from "../db/schema.ts";
import { t } from "../i18n/bg.ts";
import { type Embedder, stemOf, wordsOf } from "./embeddings.ts";

/**
 * Чии документи: на колега или на строене, което още няма колега (#70). Документите
 * на други колеги, на други собственици и изтритите не влизат никога.
 */
export type DocumentScope = { ownerId: string } & (
  | { moduleId: string; buildId?: undefined }
  | { buildId: number; moduleId?: undefined }
);

export function scopeWhere(scope: DocumentScope): SQL {
  return and(
    eq(documents.ownerId, scope.ownerId),
    scope.moduleId !== undefined
      ? eq(documents.moduleId, scope.moduleId)
      : eq(documents.buildId, scope.buildId),
    isNull(documents.deletedAt),
  ) as SQL;
}

export type Chunk = { page: number; heading: string | null; text: string };

/** Колко знака най-много има една част. */
const CHUNK_CHARS = 1200;
const HEADING = /^#{1,6}\s+(.+?)\s*#*\s*$/;
const FENCE = /^\s*```/;

function headingOf(paragraph: string): string | null {
  const line = paragraph.trim().split("\n")[0] ?? "";
  return HEADING.exec(line)?.[1]?.trim() ?? null;
}

/** Дали след текста сме в блок с код: коментарите с `#` в кода не са заглавия. */
function fenceAfter(text: string, inCode: boolean): boolean {
  const fences = text.split("\n").filter((line) => FENCE.test(line)).length;
  return fences % 2 === 1 ? !inCode : inCode;
}

/** Дълъг абзац на парчета до `CHUNK_CHARS`, по празно място. */
function pieces(paragraph: string): string[] {
  const out: string[] = [];
  let rest = paragraph;
  while (rest.length > CHUNK_CHARS) {
    const cut = rest.lastIndexOf(" ", CHUNK_CHARS);
    const at = cut > CHUNK_CHARS / 2 ? cut : CHUNK_CHARS;
    out.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest !== "") {
    out.push(rest);
  }
  return out;
}

/**
 * Документът на части за търсенето: всяка част е от една страница, абзаците се събират
 * до `CHUNK_CHARS`, а заглавие започва нова част. Всяка част помни последното заглавие.
 */
export function chunksOf(pages: string[]): Chunk[] {
  const chunks: Chunk[] = [];
  let heading: string | null = null;
  let inCode = false;
  pages.forEach((content, index) => {
    const page = index + 1;
    let current: string[] = [];
    let currentHeading = heading;
    const flush = () => {
      const text = current.join("\n\n").trim();
      if (text !== "") {
        chunks.push({ page, heading: currentHeading, text });
      }
      current = [];
      currentHeading = heading;
    };
    for (const paragraph of content.split(/\n\s*\n/)) {
      const title = inCode ? null : headingOf(paragraph);
      inCode = fenceAfter(paragraph, inCode);
      if (title !== null) {
        flush();
        heading = title;
        currentHeading = title;
      }
      for (const piece of pieces(paragraph.trim())) {
        if (current.join("\n\n").length + piece.length > CHUNK_CHARS) {
          flush();
        }
        current.push(piece);
      }
    }
    flush();
  });
  return chunks;
}

export type Section = { title: string; fromPage: number; toPage: number };

/** Съдържанието на документа: заглавията със страниците, от които до които са. */
export function sectionsOf(pages: string[]): Section[] {
  const found: { title: string; page: number }[] = [];
  let inCode = false;
  pages.forEach((content, index) => {
    for (const line of content.split("\n")) {
      if (FENCE.test(line)) {
        inCode = !inCode;
        continue;
      }
      const title = inCode ? undefined : HEADING.exec(line.trim())?.[1]?.trim();
      if (title) {
        found.push({ title, page: index + 1 });
      }
    }
  });
  return found.map((section, index) => ({
    title: section.title,
    fromPage: section.page,
    toPage: Math.max(section.page, (found[index + 1]?.page ?? pages.length + 1) - 1),
  }));
}

/**
 * Записва частите на документа, с вектори, ако има embedding модел. Ако моделът не
 * отговори, частите остават без вектори и се намират само по думи.
 */
export async function indexDocument(
  db: Db,
  embedder: Embedder | null,
  document: { id: string; ownerId: string },
  pages: string[],
): Promise<void> {
  const documentId = document.id;
  const chunks = chunksOf(pages);
  let vectors: number[][] | null = null;
  if (embedder && chunks.length > 0) {
    try {
      vectors = await embedder.embed(chunks.map((chunk) => chunk.text));
    } catch (error) {
      console.error("Embedding моделът не отговори, търси се само по думи:", error);
    }
  }
  await db.transaction(async (tx) => {
    await tx.delete(documentChunks).where(eq(documentChunks.documentId, documentId));
    const BATCH = 200;
    for (let start = 0; start < chunks.length; start += BATCH) {
      await tx.insert(documentChunks).values(
        chunks.slice(start, start + BATCH).map((chunk, offset) => {
          const vector = vectors?.[start + offset];
          return {
            ownerId: document.ownerId,
            documentId,
            page: chunk.page,
            heading: chunk.heading,
            text: chunk.text,
            embedding: vector ?? null,
            embeddingModel: vector && embedder ? embedder.model : null,
          };
        }),
      );
    }
  });
}

/** Въпросителни и служебни думи, които не помагат при търсенето по думи. */
const STOP_WORDS = new Set(
  "как какво каква какви кой коя кое кои кога къде защо колко има със във при към през или ако може както като дали тази този това тези които която който което".split(
    " ",
  ),
);

/** Заявката за пълнотекстовото търсене: всяка основа с `:*`, свързани с „или“. */
export function textQuery(question: string): string | null {
  const stems = [
    ...new Set(
      wordsOf(question)
        .filter((word) => word.length >= 3 && !STOP_WORDS.has(word))
        .map((word) => `${stemOf(word)}:*`),
    ),
  ];
  return stems.length === 0 ? null : stems.join(" | ");
}

export type Passage = {
  documentId: string;
  document: string;
  page: number;
  heading: string | null;
  text: string;
};

/** Константата на RRF: колко тежи мястото в двата списъка. */
const RRF_K = 60;
/** Колко кандидата дава всяко от двете търсения. */
const CANDIDATES = 50;
/** Колко пасажа получава колегата. */
export const SEARCH_RESULTS = 6;

/**
 * Хибридното търсене (#38): вектори (pgvector, косинус) и пълнотекстово `simple`, слети
 * с RRF. Филтърът по колега е преди сравнението, без приблизителен индекс, затова не губи
 * резултати. Сравняват се само вектори от същия модел като на въпроса.
 */
export async function searchDocuments(
  db: Db,
  embedder: Embedder | null,
  scope: DocumentScope,
  question: string,
  limit = SEARCH_RESULTS,
): Promise<Passage[]> {
  // Собственикът се проверява и в самите части, не само през `documents` (#165).
  const where = and(
    scopeWhere(scope),
    eq(documents.status, "ready"),
    eq(documentChunks.ownerId, scope.ownerId),
  );
  const ranked: number[][] = [];

  if (embedder) {
    const [vector] = await embedder.embed([question]).catch((error) => {
      console.error("Embedding моделът не отговори, търси се само по думи:", error);
      return [] as number[][];
    });
    if (vector) {
      const distance = sql`${documentChunks.embedding} <=> ${`[${vector.join(",")}]`}::vector`;
      const rows = await db
        .select({ id: documentChunks.id })
        .from(documentChunks)
        .innerJoin(documents, eq(documents.id, documentChunks.documentId))
        .where(
          and(
            where,
            isNotNull(documentChunks.embedding),
            eq(documentChunks.embeddingModel, embedder.model),
          ),
        )
        .orderBy(distance, asc(documentChunks.id))
        .limit(CANDIDATES);
      ranked.push(rows.map((row) => row.id));
    }
  }

  const text = textQuery(question);
  if (text !== null) {
    const query = sql`to_tsquery('simple', ${text})`;
    const rows = await db
      .select({ id: documentChunks.id })
      .from(documentChunks)
      .innerJoin(documents, eq(documents.id, documentChunks.documentId))
      .where(and(where, sql`${documentChunks.search} @@ ${query}`))
      .orderBy(desc(sql`ts_rank(${documentChunks.search}, ${query})`), asc(documentChunks.id))
      .limit(CANDIDATES);
    ranked.push(rows.map((row) => row.id));
  }

  const scores = new Map<number, number>();
  for (const list of ranked) {
    list.forEach((id, index) => {
      scores.set(id, (scores.get(id) ?? 0) + 1 / (RRF_K + index + 1));
    });
  }
  const best = [...scores.entries()]
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .slice(0, limit)
    .map(([id]) => id);
  if (best.length === 0) {
    return [];
  }
  const rows = await db
    .select({
      id: documentChunks.id,
      documentId: documents.id,
      document: documents.name,
      page: documentChunks.page,
      heading: documentChunks.heading,
      text: documentChunks.text,
    })
    .from(documentChunks)
    .innerJoin(documents, eq(documents.id, documentChunks.documentId))
    .where(and(inArray(documentChunks.id, best), eq(documentChunks.ownerId, scope.ownerId)));
  const byId = new Map(rows.map((row) => [row.id, row]));
  return best.flatMap((id) => {
    const row = byId.get(id);
    if (!row) {
      return [];
    }
    const { id: _, ...passage } = row;
    return [passage];
  });
}

export const SEARCH_TOOL = "search_documents";
export const CONTENTS_TOOL = "document_contents";
export const READ_TOOL = "read_document";
/** Колко страници най-много се четат наведнъж. */
export const READ_MAX_PAGES = 10;

/** Готов документ в обхвата, със страниците му, или грешка, която моделът да поправи. */
async function readyDocument(db: Db, scope: DocumentScope, id: string) {
  const [row] = await db
    .select({ id: documents.id, name: documents.name, pages: documents.pages })
    .from(documents)
    .where(and(scopeWhere(scope), eq(documents.status, "ready"), eq(documents.id, id)));
  if (!row) {
    throw new Error(t.documents.unknownDocument(id));
  }
  return { ...row, pages: row.pages ?? [] };
}

/**
 * Tools за документите над границата: търсене, съдържание и четене на раздел. Виждат
 * само документите в обхвата.
 */
export function documentTools(
  db: Db,
  embedder: Embedder | null,
  scope: DocumentScope,
): Record<string, AgentTool> {
  return {
    [SEARCH_TOOL]: {
      description: t.documents.searchTool,
      inputSchema: z.strictObject({ query: z.string().trim().min(1).max(500) }),
      execute: async (input: { query: string }) => ({
        passages: await searchDocuments(db, embedder, scope, input.query),
      }),
    },
    [CONTENTS_TOOL]: {
      description: t.documents.contentsTool,
      inputSchema: z.strictObject({ document: z.string() }),
      execute: async (input: { document: string }) => {
        const found = await readyDocument(db, scope, input.document);
        return {
          document: found.name,
          pageCount: found.pages.length,
          sections: sectionsOf(found.pages),
        };
      },
    },
    [READ_TOOL]: {
      description: t.documents.readTool(READ_MAX_PAGES),
      inputSchema: z.strictObject({
        document: z.string(),
        fromPage: z.number().int().min(1),
        toPage: z.number().int().min(1),
      }),
      execute: async (input: { document: string; fromPage: number; toPage: number }) => {
        const found = await readyDocument(db, scope, input.document);
        const from = Math.min(input.fromPage, found.pages.length);
        const to = Math.min(input.toPage, found.pages.length, from + READ_MAX_PAGES - 1);
        return {
          document: found.name,
          pages: found.pages
            .slice(from - 1, to)
            .map((text, index) => ({ page: from + index, text })),
          ...(to < input.toPage && to < found.pages.length
            ? { more: t.documents.readMore(to + 1) }
            : {}),
        };
      },
    },
  };
}
