import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  ChatStreamEvent,
  ColleagueDocumentsResponse,
  DocumentUploadResponse,
} from "@kolega/shared";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../app.ts";
import { FINISH_TOOL } from "../builder/names.ts";
import { titlesIdle } from "../chat/titles.ts";
import { type Database, migrateDatabase, openDatabase } from "../db/client.ts";
import { LOCAL_OWNER } from "../db/owner.ts";
import { builds, documentChunks } from "../db/schema.ts";
import { t } from "../i18n/bg.ts";
import { DEFAULT_MODELS } from "../models/config.ts";
import { createFakeProvider, type FakeCall, type FakeReply } from "../models/fake.ts";
import { createModelLayer } from "../models/layer.ts";
import { ensureSampleModule, loadModuleSpec } from "../modules/store.ts";
import { WHOLE_DOCUMENTS_TOKENS } from "./context.ts";
import { type Embedder, fakeEmbedder, openAiEmbedder } from "./embeddings.ts";
import type { TextExtractor } from "./extract.ts";
import {
  CONTENTS_TOOL,
  chunksOf,
  READ_TOOL,
  SEARCH_TOOL,
  searchDocuments,
  sectionsOf,
} from "./search.ts";
import { createDocumentService } from "./service.ts";

const TEACHER = `---
name: Учител
description: Помага ти да учиш по учебниците си.
recordTypes:
  - name: урок
    fields:
      - { name: тема, type: text, required: true }
---

# Предназначение

- Да уча по учебника.

# Инструкции

Отговаряй по учебника и казвай страницата.
`;

const FINANCES = `---
name: Финанси
description: Пази сметка на разходите ти.
recordTypes:
  - name: разход
    fields:
      - { name: сума, type: number, required: true }
---

# Предназначение

- Да знам за какво харча.

# Инструкции

Записвай разходите в левове.
`;

const NOW = new Date(2026, 11, 2, 21, 0);
const FILLER =
  "Учениците четат внимателно текста на урока, разглеждат схемите и решават задачите в края. ";

/** Учебник от 220 страници: глава на всеки 20 страници, а на стр. 137 е фотосинтезата. */
const PHOTOSYNTHESIS_PAGE = 137;
function textbook(): string[] {
  return Array.from({ length: 220 }, (_, index) => {
    const page = index + 1;
    const chapter = page % 20 === 1 ? `# Глава ${Math.ceil(page / 20)}\n\n` : "";
    const fact =
      page === PHOTOSYNTHESIS_PAGE
        ? "Фотосинтезата протича в хлоропластите: растението превръща светлинната енергия в химична."
        : `Урок ${page} е преговор на предишния материал.`;
    return `${chapter}${fact}\n\n${FILLER.repeat(10)}`;
  });
}

/** Извличач, който връща зададените страници по името на файла. */
function pagesExtractor(byName: Record<string, string[]>): TextExtractor {
  return async (input) => {
    const pages = byName[input.name];
    if (!pages) {
      throw new Error(`Няма страници за ${input.name}`);
    }
    return pages;
  };
}

describe("търсене в големи документи", () => {
  let database: Database;
  let dir: string;
  let coachId: string;

  beforeEach(async () => {
    database = await openDatabase("pglite://memory");
    await migrateDatabase(database);
    coachId = (await ensureSampleModule(database.db, LOCAL_OWNER)).moduleId;
    dir = await mkdtemp(join(tmpdir(), "kolega-search-"));
  });

  afterEach(async () => {
    // Заглавията на разговорите се правят на заден план: базата се затваря след тях.
    await titlesIdle();
    await database.close();
    await rm(dir, { recursive: true, force: true });
  });

  function appWith(
    pages: Record<string, string[]>,
    answers: { colleague?: FakeReply[]; builder?: FakeReply[]; codegen?: FakeReply[] } = {},
    embedder: Embedder | null = fakeEmbedder,
  ) {
    const calls = { colleague: [] as FakeCall[], builder: [] as FakeCall[] };
    const models = createModelLayer({
      models: {
        ...DEFAULT_MODELS,
        colleague: { provider: "colleague", model: "colleague" },
        builder: { provider: "builder", model: "builder" },
        codegen: { provider: "codegen", model: "codegen" },
      },
      providers: {
        colleague: createFakeProvider(
          { colleague: answers.colleague ?? [] },
          { calls: calls.colleague },
        ),
        builder: createFakeProvider({ builder: answers.builder ?? [] }, { calls: calls.builder }),
        codegen: createFakeProvider({ codegen: answers.codegen ?? [] }),
      },
    });
    const documents = createDocumentService({
      db: database.db,
      models,
      dir,
      extractor: pagesExtractor(pages),
      embedder,
      now: () => NOW,
    });
    const app = createApp({
      db: database.db,
      models,
      now: () => NOW,
      documents,
      buildPanel: async () => ({ ok: true, html: "<!doctype html>" }),
    });
    return { app, calls, documents };
  }

  type App = ReturnType<typeof appWith>["app"];

  async function upload(app: App, name: string, colleagueId: string | null) {
    const form = new FormData();
    form.append("file", new File([new TextEncoder().encode(name)], name));
    if (colleagueId) {
      form.append("colleagueId", colleagueId);
    }
    const response = await app.request("/api/documents", { method: "POST", body: form });
    expect(response.status).toBe(201);
    return (await response.json()) as DocumentUploadResponse;
  }

  async function send(app: App, text: string) {
    const response = await app.request("/api/chat/messages", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text }),
    });
    const events = (await response.text())
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => JSON.parse(line) as ChatStreamEvent);
    const last = events.at(-1);
    if (last?.type !== "done") {
      throw new Error(`Отговорът не завърши с „done“: ${JSON.stringify(events)}`);
    }
    return last.message;
  }

  const systemOf = (call: FakeCall | undefined) =>
    (call?.options.prompt ?? [])
      .filter((message) => message.role === "system")
      .map((message) => String(message.content))
      .join("\n");
  const toolsOf = (call: FakeCall | undefined) =>
    (call?.options.tools ?? []).map((tool) => tool.name);

  /** Всичко, което моделът е получил, като JSON без екраниране на кавичките в резултатите от tools. */
  const promptText = (prompt: unknown) => JSON.stringify(prompt).replaceAll('\\"', '"');

  /** Колегата отговаря от първия пасаж, който е получил от търсенето, с линк към страницата. */
  const citesFirstPassage: FakeReply = (call) => {
    const found = promptText(call.prompt).match(/"documentId":"([^"]+)".*?"page":(\d+)/);
    return found ? `Във фотосинтезата. [[doc:${found[1]}#${found[2]}]]` : "Не намерих.";
  };

  it("учебник от 220 страници при Учителя: колегата търси и отговаря с линк към правилната страница", async () => {
    const teacherId = (
      await loadModuleSpec(database.db, { ownerId: LOCAL_OWNER, markdown: TEACHER })
    ).moduleId;
    const { app, calls, documents } = appWith(
      { "biologia.pdf": textbook() },
      {
        colleague: [
          {
            toolCalls: [{ toolName: SEARCH_TOOL, input: { query: "Къде протича фотосинтезата?" } }],
          },
          citesFirstPassage,
        ],
      },
    );
    const id = (await upload(app, "biologia.pdf", teacherId)).document?.id as string;
    await documents.idle();

    const reply = await send(app, "Учител, къде протича фотосинтезата?");
    expect(reply.colleague?.name).toBe("Учител");
    expect(reply.text).toContain(`[[doc:${id}#${PHOTOSYNTHESIS_PAGE}]]`);
    // Учебникът не е в контекста, а колегата има tools за търсене.
    const system = systemOf(calls.colleague[0]);
    expect(system).not.toContain("хлоропластите");
    expect(system).toContain(`<document id="${id}" name="biologia.pdf" pages="220" />`);
    expect(toolsOf(calls.colleague[0])).toEqual(
      expect.arrayContaining([SEARCH_TOOL, CONTENTS_TOOL, READ_TOOL]),
    );
    // Пасажът носи документа, страницата и заглавието на раздела.
    const result = promptText(calls.colleague[1]?.options.prompt);
    expect(result).toContain('"document":"biologia.pdf","page":137,"heading":"Глава 7"');
  });

  it("над границата в контекста е само списъкът с документи, а под нея документите влизат цели", async () => {
    const half = "дума ".repeat(Math.ceil((WHOLE_DOCUMENTS_TOKENS * 3) / 5 / 2) + 10);
    const { app, calls, documents } = appWith(
      { "malak.txt": [`МАЛЪК ${half}`], "golyam.txt": [`ГОЛЯМ ${half}`] },
      { colleague: ["Добре.", "Добре."] },
    );
    const small = (await upload(app, "malak.txt", coachId)).document?.id as string;
    await documents.idle();

    // Под границата: целият документ, без tools за търсене.
    await send(app, "Треньор, какво пише в документите?");
    let system = systemOf(calls.colleague[0]);
    expect(system).toContain(`<document id="${small}" name="malak.txt">`);
    expect(system).toContain("МАЛЪК");
    expect(toolsOf(calls.colleague[0])).not.toContain(SEARCH_TOOL);

    // Над границата: само списъкът, дори малкият документ не влиза цял.
    const big = (await upload(app, "golyam.txt", coachId)).document?.id as string;
    await documents.idle();
    await send(app, "Треньор, а сега?");
    system = systemOf(calls.colleague[1]);
    expect(system).not.toContain("МАЛЪК");
    expect(system).not.toContain("ГОЛЯМ");
    expect(system).toContain(`<document id="${small}" name="malak.txt" pages="1" />`);
    expect(system).toContain(`<document id="${big}" name="golyam.txt" pages="1" />`);
    expect(toolsOf(calls.colleague[1])).toEqual(
      expect.arrayContaining([SEARCH_TOOL, CONTENTS_TOOL, READ_TOOL]),
    );
  });

  it("търсенето на един колега никога не връща пасажи от документите на друг колега с подобни документи", async () => {
    const financesId = (
      await loadModuleSpec(database.db, { ownerId: LOCAL_OWNER, markdown: FINANCES })
    ).moduleId;
    // Финанси имат много по-добри попадения: при филтър след търсенето Треньор би останал без нищо.
    const theirs = Array.from(
      { length: 80 },
      (_, index) => `Интервали 400 метра бягане, разход за бягане номер ${index + 1}.`,
    );
    const { app, documents } = appWith({
      "plan.pdf": ["Въведение.", "Седмица трета: интервали 6 по 400 метра."],
      "smetki.pdf": theirs,
    });
    const own = (await upload(app, "plan.pdf", coachId)).document?.id as string;
    await upload(app, "smetki.pdf", financesId);
    await documents.idle();

    const scope = { ownerId: LOCAL_OWNER, moduleId: coachId };
    const passages = await searchDocuments(
      database.db,
      fakeEmbedder,
      scope,
      "интервали 400 метра бягане",
    );
    expect(passages.length).toBeGreaterThan(0);
    expect(passages.every((passage) => passage.documentId === own)).toBe(true);
    expect(passages[0]).toMatchObject({ document: "plan.pdf", page: 2 });

    // Чужд собственик със същия колега също не вижда нищо.
    expect(
      await searchDocuments(database.db, fakeEmbedder, { ...scope, ownerId: "друг" }, "интервали"),
    ).toEqual([]);
  });

  it("част с друг owner_id не се намира, дори документът ѝ да е на собственика (#165)", async () => {
    const { app, documents } = appWith({
      "plan.pdf": ["Седмица трета: интервали 6 по 400 метра."],
    });
    await upload(app, "plan.pdf", coachId);
    await documents.idle();
    const scope = { ownerId: LOCAL_OWNER, moduleId: coachId };
    expect((await searchDocuments(database.db, fakeEmbedder, scope, "интервали")).length).toBe(1);

    await database.db.update(documentChunks).set({ ownerId: "друг" });

    expect(await searchDocuments(database.db, fakeEmbedder, scope, "интервали")).toEqual([]);
    expect(await searchDocuments(database.db, null, scope, "интервали")).toEqual([]);
  });

  it("изтрит документ изчезва веднага от резултатите и се връща с него", async () => {
    const { app, documents } = appWith({
      "plan.pdf": ["Седмица трета: интервали 6 по 400 метра."],
    });
    const id = (await upload(app, "plan.pdf", coachId)).document?.id as string;
    await documents.idle();
    const scope = { ownerId: LOCAL_OWNER, moduleId: coachId };
    const search = () => searchDocuments(database.db, fakeEmbedder, scope, "интервали");

    expect(await search()).toHaveLength(1);
    expect((await app.request(`/api/documents/${id}`, { method: "DELETE" })).status).toBe(204);
    expect(await search()).toEqual([]);
    await app.request(`/api/documents/${id}/restore`, { method: "POST" });
    expect(await search()).toHaveLength(1);
  });

  it("фалшивият embedding модел: без мрежа, името на модела стои при всеки вектор, а вектори от друг модел не се сравняват", async () => {
    const { app, documents } = appWith({
      "plan.pdf": ["Седмица трета: интервали 6 по 400 метра."],
    });
    await upload(app, "plan.pdf", coachId);
    await documents.idle();
    const rows = await database.db.select().from(documentChunks);
    expect(rows.map((row) => row.embeddingModel)).toEqual([fakeEmbedder.model]);
    expect(rows[0]?.embedding).toHaveLength(256);

    // Друг модел не вижда тези вектори: намира се само по думи.
    const other: Embedder = { model: "drug", embed: fakeEmbedder.embed };
    const scope = { ownerId: LOCAL_OWNER, moduleId: coachId };
    expect(await searchDocuments(database.db, other, scope, "интервали")).toHaveLength(1);
    expect(await searchDocuments(database.db, other, scope, "Кога?")).toEqual([]);
    expect(await searchDocuments(database.db, fakeEmbedder, scope, "Кога интервали?")).toHaveLength(
      1,
    );
  });

  it("истинският embedding модел се вика през OpenAI-съвместим адрес с името на модела", async () => {
    const sent: unknown[] = [];
    const embedder = openAiEmbedder({
      baseUrl: "http://localhost:7997/v1/",
      model: "bge-m3",
      fetchImpl: async (url, init) => {
        expect(String(url)).toBe("http://localhost:7997/v1/embeddings");
        const body = JSON.parse(String(init?.body)) as { input: string[] };
        sent.push(body);
        return Response.json({
          data: body.input.map((_, index) => ({ index, embedding: [index, 1] })).reverse(),
        });
      },
    });
    expect(await embedder.embed(["а", "б"])).toEqual([
      [0, 1],
      [1, 1],
    ]);
    expect(sent).toEqual([{ model: "bge-m3", input: ["а", "б"] }]);
  });

  it("части и съдържание: всяка част е от една страница и помни заглавието си", () => {
    const pages = [
      "# Увод\n\nПърво.",
      "Още за увода.",
      "## Глава 1\n\nНачалото.\n\n# Глава 2\n\nКрай.",
    ];
    expect(chunksOf(pages)).toEqual([
      { page: 1, heading: "Увод", text: "# Увод\n\nПърво." },
      { page: 2, heading: "Увод", text: "Още за увода." },
      { page: 3, heading: "Глава 1", text: "## Глава 1\n\nНачалото." },
      { page: 3, heading: "Глава 2", text: "# Глава 2\n\nКрай." },
    ]);
    expect(sectionsOf(pages)).toEqual([
      { title: "Увод", fromPage: 1, toPage: 2 },
      { title: "Глава 1", fromPage: 3, toPage: 3 },
      { title: "Глава 2", fromPage: 3, toPage: 3 },
    ]);
  });

  it("строителят чете документ, докато пише спецификацията, и документът остава на новия колега", async () => {
    const [build] = await database.db
      .insert(builds)
      .values({
        ownerId: LOCAL_OWNER,
        request: "Колега, който помага за ученето по учебника.",
        state: "open",
        detail: "short",
        spec: {
          name: "Учител",
          description: "Помага ти да учиш по учебниците си.",
          recordTypes: [{ name: "урок", fields: [{ name: "тема", type: "text", required: true }] }],
          purposes: ["Да уча по учебника."],
          instructions: "Отговаряй по учебника.",
          panel: "Последните уроци.",
        },
      })
      .returning();
    const { app, calls, documents } = appWith(
      { "programa.pdf": ["Учебна програма: дроби, проценти и уравнения."] },
      {
        builder: [{ toolCalls: [{ toolName: FINISH_TOOL, input: {} }] }],
        colleague: ["Добре."],
        codegen: ["```tsx\nexport default function Panel() {\n  return <p>Учител</p>;\n}\n```"],
      },
    );
    const uploaded = await upload(app, "programa.pdf", null);
    expect(uploaded.messages.at(-1)?.text).toBe(t.documents.receivedForBuild("programa.pdf"));
    await documents.idle();

    // Строителят вижда документа, докато пише.
    const summary = await send(app, "Ето програмата, ползвай я.");
    expect(systemOf(calls.builder[0])).toContain("дроби, проценти и уравнения");
    // Резюмето идва с прегледа на панела, а колегата се включва след „Да“.
    expect(summary.choices).toEqual([t.builder.accept, t.builder.fix, t.builder.change.cancel]);
    expect(summary.text.endsWith(t.builder.panelReady)).toBe(true);
    const done = await send(app, t.builder.accept);
    expect(done.text).toContain("Учител");
    const [row] = await database.db
      .select()
      .from(builds)
      .where(eq(builds.id, build?.id ?? 0));
    expect(row?.state).toBe("done");

    // Документът е в данните на новия колега и той го чете.
    const reply = await send(app, "Учител, какво има в програмата?");
    expect(reply.colleague?.name).toBe("Учител");
    expect(systemOf(calls.colleague[0])).toContain("дроби, проценти и уравнения");
    const list = (await (
      await app.request(`/api/documents?colleague=${reply.colleague?.id}`)
    ).json()) as ColleagueDocumentsResponse;
    expect(list.documents.map((document) => document.name)).toEqual(["programa.pdf"]);
  });
});
