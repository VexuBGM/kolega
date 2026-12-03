import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  ChatHistoryResponse,
  ChatStreamEvent,
  ColleagueDocumentsResponse,
  DocumentResponse,
  DocumentUploadResponse,
} from "@kolega/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../app.ts";
import { type Database, migrateDatabase, openDatabase } from "../db/client.ts";
import { LOCAL_OWNER } from "../db/owner.ts";
import { chatMessages, documents as documentsTable, proposals } from "../db/schema.ts";
import { t } from "../i18n/bg.ts";
import { DEFAULT_MODELS } from "../models/config.ts";
import { createFakeProvider, type FakeCall, type FakeReply } from "../models/fake.ts";
import { createModelLayer, defaultProviders } from "../models/layer.ts";
import { ensureSampleModule, loadModuleSpec } from "../modules/store.ts";
import { trashModule } from "../modules/trash.ts";
import { fakeExtractor, type TextExtractor } from "./extract.ts";
import { createDocumentService, type DocumentService } from "./service.ts";
import { makeTextPdf } from "./test-pdf.ts";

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

/** Пет страници; на третата има нещо, което го няма другаде. */
const PLAN_PAGES = [
  "План за тренировки. Въведение.",
  "Седмица първа: леко бягане по 3 км.",
  "Седмица трета: интервали 6 по 400 метра с почивка 90 секунди.",
  "Седмица четвърта: дълго бягане 12 км.",
  "Седмица пета: почивка и разтягане.",
];
const PAGE_THREE = "интервали 6 по 400 метра";

const NOW = new Date(2026, 11, 2, 21, 0);
const DAY = 24 * 60 * 60 * 1000;

/** Извличач, който чака, докато тестът не го пусне: документът „се обработва“. */
function heldExtractor() {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const extractor: TextExtractor = async (input) => {
    await gate;
    return fakeExtractor(input);
  };
  return { extractor, release: () => release() };
}

describe("документи на колега", () => {
  let database: Database;
  let dir: string;
  let coachId: string;
  let now: Date;

  beforeEach(async () => {
    database = await openDatabase("pglite://memory");
    await migrateDatabase(database);
    coachId = (await ensureSampleModule(database.db, LOCAL_OWNER)).moduleId;
    dir = await mkdtemp(join(tmpdir(), "kolega-documents-"));
    now = NOW;
  });

  afterEach(async () => {
    await database.close();
    await rm(dir, { recursive: true, force: true });
  });

  function appWith(
    answers: { kolega?: FakeReply[]; colleague?: FakeReply[] } = {},
    extractor: TextExtractor = fakeExtractor,
  ) {
    const calls = { kolega: [] as FakeCall[], colleague: [] as FakeCall[] };
    const models = createModelLayer({
      models: {
        ...DEFAULT_MODELS,
        kolega: { provider: "kolega", model: "kolega" },
        colleague: { provider: "colleague", model: "colleague" },
      },
      providers: {
        kolega: createFakeProvider({ kolega: answers.kolega ?? [] }, { calls: calls.kolega }),
        colleague: createFakeProvider(
          { colleague: answers.colleague ?? [] },
          { calls: calls.colleague },
        ),
      },
    });
    const documents = createDocumentService({
      db: database.db,
      models,
      dir,
      extractor,
      now: () => now,
    });
    const app = createApp({ db: database.db, models, now: () => now, documents });
    return { app, calls, documents };
  }

  type App = ReturnType<typeof appWith>["app"];

  function upload(app: App, name: string, bytes: Uint8Array, colleagueId: string | null) {
    const form = new FormData();
    form.append("file", new File([bytes], name));
    if (colleagueId) {
      form.append("colleagueId", colleagueId);
    }
    return app.request("/api/documents", { method: "POST", body: form });
  }

  async function uploaded(app: App, name: string, bytes: Uint8Array, colleagueId: string | null) {
    const response = await upload(app, name, bytes, colleagueId);
    expect(response.status).toBe(201);
    return (await response.json()) as DocumentUploadResponse;
  }

  async function send(app: App, text: string) {
    const response = await app.request("/api/chat/messages", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text }),
    });
    expect(response.status).toBe(200);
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

  async function history(app: App) {
    const response = await app.request("/api/chat");
    return ((await response.json()) as ChatHistoryResponse).messages;
  }

  async function listOf(app: App, moduleId: string) {
    const response = await app.request(`/api/documents?colleague=${moduleId}`);
    expect(response.status).toBe(200);
    return (await response.json()) as ColleagueDocumentsResponse;
  }

  /** Всичко, което колегата е получил като инструкции при едно извикване. */
  const systemOf = (call: FakeCall | undefined) =>
    (call?.options.prompt ?? [])
      .filter((message) => message.role === "system")
      .map((message) => String(message.content))
      .join("\n");

  /** Колегата отговаря от първия документ в инструкциите си, с линк към страница 3. */
  const citesPageThree: FakeReply = (call) => {
    const system = (call.prompt ?? [])
      .filter((message) => message.role === "system")
      .map((message) => String(message.content))
      .join("\n");
    const id = system.match(/<document id="([^"]+)"/)?.[1];
    return id ? `На трета седмица: ${PAGE_THREE}. [[doc:${id}#3]]` : "Не знам.";
  };

  async function readyPlan(app: App, documents: DocumentService) {
    const response = await uploaded(app, "plan.pdf", makeTextPdf(PLAN_PAGES), coachId);
    await documents.idle();
    return response.document?.id as string;
  }

  it("PDF от 5 страници: „обработва се“, после колегата казва, че е готов, и отговаря с линк към страница 3", async () => {
    const held = heldExtractor();
    const { app, calls, documents } = appWith({ colleague: [citesPageThree] }, held.extractor);

    const response = await uploaded(app, "plan.pdf", makeTextPdf(PLAN_PAGES), coachId);
    expect(response.messages.map((message) => [message.role, message.text])).toEqual([
      ["user", t.documents.attached("plan.pdf")],
      ["assistant", t.documents.received("plan.pdf")],
    ]);
    expect(response.messages[1]?.colleague?.name).toBe("Треньор");
    expect(response.messages[1]?.text).toContain("Обработва се");
    expect(response.document?.status).toBe("processing");
    const id = response.document?.id as string;

    const processing = async () =>
      (await (await app.request("/api/documents/processing")).json()) as {
        count: number;
        lastMessageId: number;
      };
    expect(await processing()).toEqual({ count: 1, lastMessageId: response.messages[1]?.id });

    held.release();
    await documents.idle();
    const ready = (await history(app)).at(-1);
    expect(ready?.text).toBe(t.documents.ready("plan.pdf"));
    expect(ready?.colleague?.name).toBe("Треньор");
    expect(await processing()).toEqual({ count: 0, lastMessageId: ready?.id });

    const viewed = (await (await app.request(`/api/documents/${id}`)).json()) as DocumentResponse;
    expect(viewed.document.status).toBe("ready");
    expect(viewed.document.pageCount).toBe(5);
    expect(viewed.pages[2]).toContain(PAGE_THREE);

    const reply = await send(app, "Треньор, какво пише за третата седмица?");
    expect(reply.colleague?.name).toBe("Треньор");
    expect(reply.text).toContain(`[[doc:${id}#3]]`);
    const system = systemOf(calls.colleague[0]);
    expect(system).toContain(`<page number="3">\n${PLAN_PAGES[2]}`);
    expect(system).toContain("[[doc:<id>#<страница>]]");
    // Документите са отделна част с отбелязване за prompt caching.
    const parts = calls.colleague[0]?.options.prompt.filter((message) => message.role === "system");
    expect(parts?.at(-1)?.providerOptions).toEqual({
      anthropic: { cacheControl: { type: "ephemeral" } },
    });
  });

  it("докато документът се обработва, колегата знае, че не е готов, и не вижда съдържанието му", async () => {
    const held = heldExtractor();
    const { app, calls, documents } = appWith({ colleague: ["Още не е готов."] }, held.extractor);
    await uploaded(app, "plan.pdf", makeTextPdf(PLAN_PAGES), coachId);

    await send(app, "Треньор, какво пише на страница 3?");
    const system = systemOf(calls.colleague[0]);
    expect(system).toContain("Още се обработват");
    expect(system).toContain("„plan.pdf“");
    expect(system).toContain("кажи, че още не са готови");
    expect(system).not.toContain(PAGE_THREE);

    held.release();
    await documents.idle();
  });

  it("отказва друг формат, файл над 50 MB и PDF над 1000 страници с ясна причина", async () => {
    const { app } = appWith();
    const wrong = await upload(app, "program.exe", new Uint8Array([1, 2, 3]), coachId);
    expect(wrong.status).toBe(400);
    expect(await wrong.json()).toEqual({ error: "format" });

    const big = await upload(app, "big.pdf", new Uint8Array(50 * 1024 * 1024 + 1), coachId);
    expect(big.status).toBe(413);
    expect(await big.json()).toEqual({ error: "too-big" });

    const pages = Array.from({ length: 1001 }, (_, index) => `Страница ${index + 1}`);
    const long = await upload(app, "long.pdf", makeTextPdf(pages), coachId);
    expect(long.status).toBe(400);
    expect(await long.json()).toEqual({ error: "too-many-pages" });

    // Нищо не е записано: нито в базата, нито в папката, нито в чата.
    expect((await listOf(app, coachId)).documents).toEqual([]);
    expect(await readdir(dir)).toEqual([]);
  });

  it("документ, за който страниците се разбират чак при извличането, също се отказва над 1000", async () => {
    const many: TextExtractor = async () => Array.from({ length: 1001 }, () => "текст");
    const { app, documents } = appWith({}, many);
    await uploaded(app, "kniga.docx", new Uint8Array([80, 75, 3, 4]), coachId);
    await documents.idle();
    expect((await history(app)).at(-1)?.text).toBe(t.documents.tooManyPages("kniga.docx"));
    expect((await listOf(app, coachId)).documents[0]?.status).toBe("failed");
  });

  it("същият файл втори път: колегата казва, че вече е качен", async () => {
    const { app, documents } = appWith();
    await readyPlan(app, documents);
    const again = await uploaded(app, "kopie.pdf", makeTextPdf(PLAN_PAGES), coachId);
    expect(again.messages.at(-1)?.text).toBe(t.documents.alreadyUploaded("kopie.pdf"));
    expect(again.messages.at(-1)?.colleague?.name).toBe("Треньор");
    expect(again.document).toBeNull();
    expect((await listOf(app, coachId)).documents).toHaveLength(1);
  });

  it("друг файл със същото име: колегата пита дали заменя стария, и „Замени“ слага стария в кошчето", async () => {
    const { app, documents } = appWith();
    const oldId = await readyPlan(app, documents);
    const asked = await uploaded(app, "plan.pdf", makeTextPdf(["Нов план."]), coachId);
    const question = asked.messages.at(-1);
    expect(question?.text).toBe(t.documents.sameName("plan.pdf"));
    expect(question?.choices).toEqual([t.documents.replace, t.documents.keepOld]);

    const reply = await send(app, t.documents.replace);
    expect(reply.text).toBe(t.documents.replaced("plan.pdf"));
    await documents.idle();
    const list = await listOf(app, coachId);
    expect(list.documents.map((document) => [document.name, document.status])).toEqual([
      ["plan.pdf", "ready"],
    ]);
    expect(list.documents[0]?.id).not.toBe(oldId);
    expect(list.trash.map((document) => document.id)).toEqual([oldId]);
  });

  it("„Остави стария“ пази стария и маха новия", async () => {
    const { app, documents } = appWith();
    const oldId = await readyPlan(app, documents);
    await uploaded(app, "plan.pdf", makeTextPdf(["Нов план."]), coachId);
    const reply = await send(app, t.documents.keepOld);
    expect(reply.text).toBe(t.documents.keptOld("plan.pdf"));
    const list = await listOf(app, coachId);
    expect(list.documents.map((document) => document.id)).toEqual([oldId]);
    expect(await readdir(dir)).toEqual([oldId]);
  });

  it("изтрит документ: колегата не отговаря от него, а той е в кошчето и се връща", async () => {
    const { app, calls, documents } = appWith({ colleague: ["Не знам.", citesPageThree] });
    const id = await readyPlan(app, documents);

    expect((await app.request(`/api/documents/${id}`, { method: "DELETE" })).status).toBe(204);
    await send(app, "Треньор, какво пише на страница 3?");
    expect(systemOf(calls.colleague[0])).not.toContain(PAGE_THREE);
    let list = await listOf(app, coachId);
    expect(list.documents).toEqual([]);
    expect(list.trash.map((document) => document.id)).toEqual([id]);

    expect((await app.request(`/api/documents/${id}/restore`, { method: "POST" })).status).toBe(
      204,
    );
    list = await listOf(app, coachId);
    expect(list.documents.map((document) => document.id)).toEqual([id]);
    expect((await send(app, "Треньор, а сега?")).text).toContain(`[[doc:${id}#3]]`);
  });

  it("кошчето пази 30 дни, после документът и файлът изчезват", async () => {
    const { app, documents } = appWith();
    const id = await readyPlan(app, documents);
    await app.request(`/api/documents/${id}`, { method: "DELETE" });

    now = new Date(NOW.getTime() + 29 * DAY);
    expect((await listOf(app, coachId)).trash).toHaveLength(1);
    now = new Date(NOW.getTime() + 31 * DAY);
    expect((await listOf(app, coachId)).trash).toEqual([]);
    expect(await readdir(dir)).toEqual([]);
  });

  it("друг колега не вижда документа в контекста си", async () => {
    const financesId = (
      await loadModuleSpec(database.db, { ownerId: LOCAL_OWNER, markdown: FINANCES })
    ).moduleId;
    const { app, calls, documents } = appWith({ colleague: ["Не знам за това."] });
    const id = await readyPlan(app, documents);

    await send(app, "Финанси, какво пише на страница 3?");
    const system = systemOf(calls.colleague[0]);
    expect(system).toContain("Финанси");
    expect(system).not.toContain(PAGE_THREE);
    expect(system).not.toContain(id);
    expect(system).not.toContain("plan.pdf");
    expect((await listOf(app, financesId)).documents).toEqual([]);
  });

  it("колега, изтрит завинаги от кошчето, отнася документите си: редовете и файловете", async () => {
    const financesId = (
      await loadModuleSpec(database.db, { ownerId: LOCAL_OWNER, markdown: FINANCES })
    ).moduleId;
    const { app, documents } = appWith();
    const coachDocument = await readyPlan(app, documents);
    const financesDocument = (
      await uploaded(app, "smetki.pdf", makeTextPdf(["Ток 80 лв."]), financesId)
    ).document?.id as string;
    await documents.idle();

    const trashed = await app.request("/api/trash", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ moduleId: financesId }),
    });
    expect(trashed.status).toBe(204);
    // В кошчето колегата още си пази документа.
    expect((await readdir(dir)).sort()).toEqual([coachDocument, financesDocument].sort());

    now = new Date(NOW.getTime() + 31 * DAY);
    expect((await app.request("/api/trash")).status).toBe(200);
    const left = await database.db.select({ id: documentsTable.id }).from(documentsTable);
    expect(left.map((row) => row.id)).toEqual([coachDocument]);
    expect(await readdir(dir)).toEqual([coachDocument]);
  });

  it("тяло над 50 MB се отказва с 413, преди файлът да се прочете", async () => {
    const { app } = appWith();
    const total = 60 * 1024 * 1024;
    const chunk = new Uint8Array(1024 * 1024);
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent >= total) {
          controller.close();
          return;
        }
        sent += chunk.byteLength;
        controller.enqueue(chunk);
      },
    });
    const response = await app.request("/api/documents", {
      method: "POST",
      headers: {
        "content-type": "multipart/form-data; boundary=x",
        "content-length": String(total),
      },
      body,
      duplex: "half",
    } as RequestInit);
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: "too-big" });
    expect(sent).toBeLessThan(total);
    expect(await readdir(dir)).toEqual([]);
  });

  it("качено в отделния чат на колега: съобщенията са там, не в главния чат", async () => {
    const { app, documents } = appWith();
    const form = new FormData();
    form.append("file", new File([makeTextPdf(PLAN_PAGES)], "plan.pdf"));
    form.append("chat", coachId);
    const response = await app.request("/api/documents", { method: "POST", body: form });
    expect(response.status).toBe(201);
    await documents.idle();

    const own = (await (
      await app.request(`/api/chat/kolegi/${coachId}`)
    ).json()) as ChatHistoryResponse;
    expect(own.messages.map((message) => message.text)).toEqual([
      t.documents.attached("plan.pdf"),
      t.documents.received("plan.pdf"),
      t.documents.ready("plan.pdf"),
    ]);
    expect((await history(app)).map((message) => message.text)).not.toContain(
      t.documents.ready("plan.pdf"),
    );
    const processing = (await (
      await app.request(`/api/documents/processing?chat=${coachId}`)
    ).json()) as { lastMessageId: number };
    expect(processing.lastMessageId).toBe(own.messages.at(-1)?.id);
  });

  it("документ, даден на KOLEGA: пита на кой колега да го даде, предлага най-подходящия и го дава на избрания", async () => {
    await loadModuleSpec(database.db, { ownerId: LOCAL_OWNER, markdown: FINANCES });
    const { app, calls, documents } = appWith({
      kolega: [{ toolCalls: [{ toolName: "give_document", input: { colleague: "Финанси" } }] }],
    });

    const asked = await uploaded(app, "smetki-noemvri.pdf", makeTextPdf(["Ток 80 лв."]), null);
    const question = asked.messages.at(-1);
    expect(question?.colleague).toBeNull();
    expect(question?.text).toBe(t.documents.whichColleague("smetki-noemvri.pdf", "Финанси"));
    expect(question?.choices).toEqual(["Финанси", "Треньор"]);
    expect(JSON.stringify(calls.kolega[0]?.options.prompt)).toContain("smetki-noemvri.pdf");

    const reply = await send(app, "Финанси");
    expect(reply.colleague?.name).toBe("Финанси");
    expect(reply.text).toBe(t.documents.received("smetki-noemvri.pdf"));
    await documents.idle();
    const financesId = reply.colleague?.id as string;
    expect((await listOf(app, financesId)).documents.map((document) => document.status)).toEqual([
      "ready",
    ]);
    expect((await listOf(app, coachId)).documents).toEqual([]);
  });

  async function newChat(app: App, path = "/api/chat") {
    const response = await app.request(`${path}/new`, { method: "POST" });
    expect(response.status).toBe(200);
    return ((await response.json()) as ChatHistoryResponse).messages;
  }

  it("след „Нов разговор“ KOLEGA пита пак на кой колега да даде документа, и изборът минава (#182)", async () => {
    await loadModuleSpec(database.db, { ownerId: LOCAL_OWNER, markdown: FINANCES });
    const { app, documents } = appWith();
    await uploaded(app, "smetki.pdf", makeTextPdf(["Ток 80 лв."]), null);

    const fresh = await newChat(app);

    expect(fresh).toEqual([
      expect.objectContaining({
        role: "assistant",
        colleague: null,
        text: t.documents.whichColleague("smetki.pdf", null),
        choices: ["Треньор", "Финанси"],
      }),
    ]);
    const reply = await send(app, "Финанси");
    expect(reply.text).toBe(t.documents.received("smetki.pdf"));
    await documents.idle();
    const financesId = reply.colleague?.id as string;
    expect((await listOf(app, financesId)).documents.map((document) => document.status)).toEqual([
      "ready",
    ]);
  });

  it("след „Нов разговор“ колегата пита пак дали новият файл заменя стария", async () => {
    const { app, documents } = appWith();
    const oldId = await readyPlan(app, documents);
    await uploaded(app, "plan.pdf", makeTextPdf(["Нов план."]), coachId);

    const fresh = await newChat(app);

    expect(fresh).toEqual([
      expect.objectContaining({
        colleague: { id: coachId, name: "Треньор" },
        text: t.documents.sameName("plan.pdf"),
        choices: [t.documents.replace, t.documents.keepOld],
      }),
    ]);
    expect((await send(app, t.documents.keepOld)).text).toBe(t.documents.keptOld("plan.pdf"));
    expect((await listOf(app, coachId)).documents.map((document) => document.id)).toEqual([oldId]);
  });

  it("въпросът за документ от отделния чат на колега се задава пак само там", async () => {
    const { app, documents } = appWith();
    await readyPlan(app, documents);
    const form = new FormData();
    form.append("file", new File([makeTextPdf(["Нов план."])], "plan.pdf"));
    form.append("chat", coachId);
    expect((await app.request("/api/documents", { method: "POST", body: form })).status).toBe(201);

    expect(await newChat(app)).toEqual([]);
    const fresh = await newChat(app, `/api/chat/kolegi/${coachId}`);
    expect(fresh.map((message) => message.text)).toEqual([t.documents.sameName("plan.pdf")]);
  });

  it("с чакащо предложение и чакащ документ въпросът за документа е последен и изборът минава", async () => {
    const financesId = (
      await loadModuleSpec(database.db, { ownerId: LOCAL_OWNER, markdown: FINANCES })
    ).moduleId;
    const { app, documents } = appWith();
    const oldId = await readyPlan(app, documents);
    const [message] = await database.db
      .insert(chatMessages)
      .values({ ownerId: LOCAL_OWNER, role: "assistant", text: "Предлагам.", moduleId: coachId })
      .returning({ id: chatMessages.id });
    await database.db.insert(proposals).values({
      ownerId: LOCAL_OWNER,
      fromModuleId: coachId,
      toModuleId: financesId,
      type: "разход",
      fields: {},
      messageId: message?.id,
    });
    await uploaded(app, "plan.pdf", makeTextPdf(["Нов план."]), coachId);

    const fresh = await newChat(app);

    expect(fresh.map((entry) => entry.text)).toEqual([
      t.proposal.stillPending(1),
      t.documents.sameName("plan.pdf"),
    ]);
    expect((await send(app, t.documents.keepOld)).text).toBe(t.documents.keptOld("plan.pdf"));
    expect((await listOf(app, coachId)).documents.map((document) => document.id)).toEqual([oldId]);
  });

  /** Всички съобщения от отговора на чата, по реда им. */
  async function replies(app: App, text: string) {
    const response = await app.request("/api/chat/messages", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text }),
    });
    return (await response.text())
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => JSON.parse(line) as ChatStreamEvent)
      .flatMap((event) => (event.type === "message" || event.type === "done" ? [event] : []));
  }

  it("два документа чакат избор: след отговора за единия KOLEGA пита за другия (#188)", async () => {
    await loadModuleSpec(database.db, { ownerId: LOCAL_OWNER, markdown: FINANCES });
    const { app, documents } = appWith();
    await uploaded(app, "smetki.pdf", makeTextPdf(["Ток 80 лв."]), null);
    await uploaded(app, "trenirovki.pdf", makeTextPdf(["5 км."]), null);

    const first = await replies(app, "Треньор");

    expect(first.map((event) => [event.type, event.message.text])).toEqual([
      ["message", t.documents.received("trenirovki.pdf")],
      ["done", t.documents.whichColleague("smetki.pdf", null)],
    ]);
    expect(first[1]?.message.choices).toEqual(["Треньор", "Финанси"]);
    expect((await history(app)).at(-1)?.text).toBe(t.documents.whichColleague("smetki.pdf", null));

    const second = await replies(app, "Финанси");
    expect(second.map((event) => event.message.text)).toEqual([t.documents.received("smetki.pdf")]);
    await documents.idle();
    const financesId = second[0]?.message.colleague?.id as string;
    expect((await listOf(app, financesId)).documents.map((document) => document.name)).toEqual([
      "smetki.pdf",
    ]);
    expect((await listOf(app, coachId)).documents.map((document) => document.name)).toEqual([
      "trenirovki.pdf",
    ]);
  });

  it("съобщението „готов“ след въпроса за следващия документ не пречи на отговора", async () => {
    await loadModuleSpec(database.db, { ownerId: LOCAL_OWNER, markdown: FINANCES });
    const { app, documents } = appWith();
    await uploaded(app, "smetki.pdf", makeTextPdf(["Ток 80 лв."]), null);
    await uploaded(app, "trenirovki.pdf", makeTextPdf(["5 км."]), null);
    await replies(app, "Треньор");
    await documents.idle();
    expect((await history(app)).at(-1)?.text).toBe(t.documents.ready("trenirovki.pdf"));

    const second = await replies(app, "Финанси");

    expect(second.map((event) => event.message.text)).toEqual([t.documents.received("smetki.pdf")]);
  });

  it("отговор на по-стар въпрос, след който потребителят е писал, не се приема", async () => {
    await loadModuleSpec(database.db, { ownerId: LOCAL_OWNER, markdown: FINANCES });
    const { app } = appWith({ colleague: ["Здрасти.", "Тук съм."] });
    await uploaded(app, "smetki.pdf", makeTextPdf(["Ток 80 лв."]), null);
    await send(app, "Треньор, здравей");

    expect((await send(app, "Финанси")).text).not.toBe(t.documents.received("smetki.pdf"));
  });

  it("докато документът още чака „Замени“ или „Остави стария“, не се пита за следващия", async () => {
    const { app, documents } = appWith();
    await readyPlan(app, documents);
    await uploaded(app, "drug.pdf", makeTextPdf(["Друг."]), null);
    await uploaded(app, "plan.pdf", makeTextPdf(["Нов план."]), null);

    const chosen = await replies(app, "Треньор");
    expect(chosen.map((event) => event.message.text)).toEqual([t.documents.sameName("plan.pdf")]);

    const kept = await replies(app, t.documents.keepOld);
    expect(kept.map((event) => event.message.text)).toEqual([
      t.documents.keptOld("plan.pdf"),
      t.documents.whichColleague("drug.pdf", null),
    ]);
  });

  it("колегата на чакащия документ е в кошчето: KOLEGA пита на кой друг колега да го даде (#189)", async () => {
    await loadModuleSpec(database.db, { ownerId: LOCAL_OWNER, markdown: FINANCES });
    const { app, documents } = appWith();
    await readyPlan(app, documents);
    await uploaded(app, "plan.pdf", makeTextPdf(["Нов план."]), coachId);
    await trashModule(database.db, { ownerId: LOCAL_OWNER, moduleId: coachId }, now);

    const fresh = await newChat(app);

    expect(fresh).toEqual([
      expect.objectContaining({
        colleague: null,
        text: t.documents.whichColleague("plan.pdf", null),
        choices: ["Финанси"],
      }),
    ]);
    const reply = await send(app, "Финанси");
    expect(reply.text).toBe(t.documents.received("plan.pdf"));
    await documents.idle();
    const financesId = reply.colleague?.id as string;
    expect((await listOf(app, financesId)).documents.map((document) => document.status)).toEqual([
      "ready",
    ]);
  });

  it("колегата отиде в кошчето, докато въпросът „Замени“ стои в чата: KOLEGA пита на кой друг колега", async () => {
    await loadModuleSpec(database.db, { ownerId: LOCAL_OWNER, markdown: FINANCES });
    const { app, documents } = appWith();
    await readyPlan(app, documents);
    await uploaded(app, "plan.pdf", makeTextPdf(["Нов план."]), coachId);
    await trashModule(database.db, { ownerId: LOCAL_OWNER, moduleId: coachId }, now);

    const reply = await send(app, t.documents.replace);

    expect(reply).toMatchObject({
      text: t.documents.whichColleague("plan.pdf", null),
      choices: ["Финанси"],
    });
    expect((await send(app, "Финанси")).text).toBe(t.documents.received("plan.pdf"));
  });

  it("избраният колега отиде в кошчето преди избора: KOLEGA пита пак с останалите", async () => {
    await loadModuleSpec(database.db, { ownerId: LOCAL_OWNER, markdown: FINANCES });
    const { app } = appWith();
    await uploaded(app, "smetki.pdf", makeTextPdf(["Ток 80 лв."]), null);
    await trashModule(database.db, { ownerId: LOCAL_OWNER, moduleId: coachId }, now);

    const reply = await send(app, "Треньор");

    expect(reply).toMatchObject({
      text: t.documents.whichColleague("smetki.pdf", null),
      choices: ["Финанси"],
    });
  });

  it("бутон на друг въпрос не се взима за отговор за чакащия документ", async () => {
    await loadModuleSpec(database.db, { ownerId: LOCAL_OWNER, markdown: FINANCES });
    const { app, documents } = appWith();
    await uploaded(app, "smetki.pdf", makeTextPdf(["Ток 80 лв."]), null);
    await trashModule(database.db, { ownerId: LOCAL_OWNER, moduleId: coachId }, now);
    const other = async (choices: string[], answer: string) => {
      await database.db.insert(chatMessages).values([
        { ownerId: LOCAL_OWNER, role: "user", text: "искам колега за четене" },
        { ownerId: LOCAL_OWNER, role: "assistant", text: "Колко подробно?", choices },
        { ownerId: LOCAL_OWNER, role: "user", text: answer },
      ]);
      return documents.answer(LOCAL_OWNER, answer);
    };

    // Строителят пита нещо свое, а KOLEGA пита кой колега да поеме.
    expect(await other(["Кратко", "Подробно"], "Кратко")).toBeNull();
    expect(await other(["Финанси", "Треньор"], "Финанси")).toBeNull();
    expect(await other(["Финанси", "Треньор"], "Треньор")).toBeNull();
    const [row] = await database.db.select().from(documentsTable);
    expect(row?.status).toBe("awaiting");
  });

  it("чакащ документ, а колеги вече няма: KOLEGA казва това и документът се маха", async () => {
    const { app } = appWith();
    await uploaded(app, "plan.pdf", makeTextPdf(["План."]), null);
    await trashModule(database.db, { ownerId: LOCAL_OWNER, moduleId: coachId }, now);

    const fresh = await newChat(app);

    expect(fresh.map((message) => message.text)).toEqual([t.documents.noColleagues("plan.pdf")]);
    expect(await database.db.select().from(documentsTable)).toEqual([]);
    expect(await readdir(dir)).toEqual([]);
  });

  it("без чакащ документ новият разговор е празен", async () => {
    const { app, documents } = appWith();
    await readyPlan(app, documents);
    expect(await newChat(app)).toEqual([]);
  });

  it("обикновено съобщение не се взима за отговор на въпрос за документ", async () => {
    const { app } = appWith({ colleague: ["Здрасти."] });
    await uploaded(app, "plan.pdf", makeTextPdf(PLAN_PAGES), null);
    // Пише на колегата по име, а не избира с бутона: чатът продължава както обикновено.
    const reply = await send(app, "Треньор, здравей");
    expect(reply.text).toBe("Здрасти.");
    expect((await listOf(app, coachId)).documents).toEqual([]);
  });

  it("TXT и MD се четат направо, без Docling", async () => {
    const { app, documents } = appWith();
    const response = await uploaded(
      app,
      "belezhki.md",
      new TextEncoder().encode("# Бележки\nБягай бавно."),
      coachId,
    );
    await documents.idle();
    const viewed = (await (
      await app.request(`/api/documents/${response.document?.id}`)
    ).json()) as DocumentResponse;
    expect(viewed.pages).toEqual(["# Бележки\nБягай бавно."]);
    const file = await app.request(`/api/documents/${response.document?.id}/file`);
    expect(file.headers.get("content-type")).toContain("text/markdown");
  });

  it("съобщенията за документите остават в разговора", async () => {
    const { app, documents } = appWith();
    await readyPlan(app, documents);
    const rows = await database.db.select().from(chatMessages);
    expect(rows.map((row) => row.text)).toEqual([
      t.documents.attached("plan.pdf"),
      t.documents.received("plan.pdf"),
      t.documents.ready("plan.pdf"),
    ]);
  });

  it("ехо моделът за пробите в браузър посочва страницата, в която е думата от въпроса", async () => {
    const models = createModelLayer({
      models: { ...DEFAULT_MODELS, colleague: { provider: "fake", model: "echo" } },
      providers: defaultProviders({ anthropicApiKey: undefined }),
    });
    const documents = createDocumentService({
      db: database.db,
      models,
      dir,
      extractor: fakeExtractor,
      now: () => now,
    });
    const app = createApp({ db: database.db, models, now: () => now, documents });
    const id = await readyPlan(app, documents);
    const reply = await send(app, "Треньор, какво пише за интервали?");
    expect(reply.text).toContain(`[[doc:${id}#3]]`);
  });
});
