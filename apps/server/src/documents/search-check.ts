import { readFileSync } from "node:fs";
import { migrateDatabase, openDatabase } from "../db/client.ts";
import { documents } from "../db/schema.ts";
import { type Embedder, embedderOf, embeddingsConfigFromEnv, fakeEmbedder } from "./embeddings.ts";
import { indexDocument, searchDocuments } from "./search.ts";

/**
 * `pnpm test:search`: собственият тест на търсенето на български (#70). Не е част от
 * `pnpm check`. Учебникът е истински (search-check/textbook.json), въпросите са с известен
 * отговор, а страницата е тази, на която е отговорът. Отчетът казва колко отговора са
 * в първите 5 пасажа.
 *
 * С `KOLEGA_EMBEDDINGS_URL` търси с истинския embedding модел (bge-m3), иначе с фалшивия.
 */

const TOP = 5;
const OWNER = "search-check";
const MODULE = "uchitel";

type Textbook = { title: string; source: string; license: string; pages: string[] };
type Question = { question: string; answer: string };

const read = <T>(name: string) =>
  JSON.parse(readFileSync(new URL(`./search-check/${name}`, import.meta.url), "utf8")) as T;

/** Страницата с отговора. Отговорът трябва да е точно на една страница. */
function pageOf(pages: string[], question: Question): number {
  const found = pages.flatMap((text, index) => (text.includes(question.answer) ? [index + 1] : []));
  if (found.length !== 1) {
    throw new Error(
      `„${question.answer}“ трябва да е на точно една страница, а е на [${found.join(", ")}].`,
    );
  }
  return found[0] as number;
}

async function run(embedder: Embedder | null, label: string) {
  const textbook = read<Textbook>("textbook.json");
  const questions = read<Question[]>("questions.json");
  const database = await openDatabase("pglite://memory");
  try {
    await migrateDatabase(database);
    const id = "uchebnik";
    await database.db.insert(documents).values({
      id,
      ownerId: OWNER,
      moduleId: MODULE,
      name: "uchebnik.pdf",
      format: "pdf",
      size: 0,
      sha256: "",
      status: "ready",
      pages: textbook.pages,
    });
    await indexDocument(database.db, embedder, { id, ownerId: OWNER }, textbook.pages);

    let top1 = 0;
    let top5 = 0;
    console.log(`\n${label}`);
    console.log("| # | Въпрос | Страница | Намерени страници | В първите 5 |");
    console.log("| - | ------ | -------- | ----------------- | ----------- |");
    for (const [index, question] of questions.entries()) {
      const page = pageOf(textbook.pages, question);
      const passages = await searchDocuments(
        database.db,
        embedder,
        { ownerId: OWNER, moduleId: MODULE },
        question.question,
        TOP,
      );
      const pages = passages.map((passage) => passage.page);
      const hit = pages.includes(page);
      top1 += pages[0] === page ? 1 : 0;
      top5 += hit ? 1 : 0;
      console.log(
        `| ${index + 1} | ${question.question} | ${page} | ${pages.join(", ")} | ${hit ? "да" : "не"} |`,
      );
    }
    const percent = (count: number) => Math.round((count / questions.length) * 100);
    console.log(
      `\nВ първите ${TOP}: ${top5} от ${questions.length} (${percent(top5)}%). На първо място: ${top1} (${percent(top1)}%).`,
    );
    return { top5, top1, total: questions.length };
  } finally {
    await database.close();
  }
}

const textbook = read<Textbook>("textbook.json");
console.log(`Учебник: ${textbook.title}, ${textbook.pages.length} страници.`);
console.log(`Източник: ${textbook.source}. Лиценз: ${textbook.license}`);

const real = embedderOf(embeddingsConfigFromEnv(process.env));
const embedder = real ?? fakeEmbedder;
await run(
  embedder,
  real
    ? `## Хибридно: ${real.model} + пълнотекстово`
    : "## Хибридно: фалшив embedding модел + пълнотекстово (няма KOLEGA_EMBEDDINGS_URL)",
);
await run(null, "## Само пълнотекстово (simple)");
