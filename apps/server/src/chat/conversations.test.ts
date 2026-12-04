import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  ChatConversationsResponse,
  ChatHistoryResponse,
  ChatMessage,
  ChatProposalResponse,
  ChatStreamEvent,
  DocumentUploadResponse,
} from "@kolega/shared";
import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../app.ts";
import { type Database, migrateDatabase, openDatabase } from "../db/client.ts";
import { LOCAL_OWNER } from "../db/owner.ts";
import { chatMessages, conversations, documents as documentsTable } from "../db/schema.ts";
import { fakeExtractor } from "../documents/extract.ts";
import { createDocumentService } from "../documents/service.ts";
import { t } from "../i18n/bg.ts";
import { DEFAULT_MODELS } from "../models/config.ts";
import { createFakeProvider, type FakeCall, type FakeReply, fakeTitle } from "../models/fake.ts";
import { createModelLayer } from "../models/layer.ts";
import { ensureSampleModule, loadModuleSpec } from "../modules/store.ts";
import { INTRO_MESSAGE } from "./kolega.ts";
import { PROPOSE_TOOL } from "./proposals.ts";
import { cleanTitle, titlesIdle } from "./titles.ts";

const TODAY = new Date(2026, 11, 4, 9, 0);
const MAIN = "/api/chat";

const ORGANIZER = `---
name: Организатор
description: Подрежда задачите и срещите ти.
recordTypes:
  - name: събитие
    fields:
      - { name: дата, type: date, required: true }
      - { name: час, type: text, required: true }
      - { name: заглавие, type: text, required: true }
---

# Предназначение

- Да знам кога съм зает и кога съм свободен.

# Инструкции

Пази срещите подредени по дата и час.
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

const migrationsFolder = fileURLToPath(new URL("../../drizzle", import.meta.url));

/** Migrations само до тази преди разговорите (#210): базата както е била с „Нов разговор“ (#180). */
async function migrateBeforeConversations(database: Database, dir: string) {
  await cp(migrationsFolder, dir, { recursive: true });
  const journalPath = join(dir, "meta", "_journal.json");
  const journal = JSON.parse(await readFile(journalPath, "utf8")) as {
    entries: { tag: string }[];
  };
  // Всичко до разговорите, без тях и без по-новите.
  const cut = journal.entries.findIndex((entry) => entry.tag === "0015_conversations");
  journal.entries = journal.entries.slice(0, cut);
  await writeFile(journalPath, JSON.stringify(journal));
  await database.migrate(dir);
}

describe("migration на старите разговори", () => {
  let database: Database;
  let dir: string;

  beforeEach(async () => {
    database = await openDatabase("pglite://memory");
    dir = await mkdtemp(join(tmpdir(), "kolega-migrations-"));
  });

  afterEach(async () => {
    // Заглавията на разговорите се правят на заден план: базата се затваря след тях.
    await titlesIdle();
    await database.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("отметката от „Нов разговор“ дели чата на два разговора, а чат без отметка е един", async () => {
    await migrateBeforeConversations(database, dir);
    const db = database.db;
    // Главен чат: 2 съобщения, „Нов разговор“, още 2. Чатът на колега: 2 съобщения без отметка.
    await db.execute(sql`
      insert into chat_messages (owner_id, role, text, chat_module_id, created_at) values
        ('local', 'assistant', 'Здравей, аз съм KOLEGA.', null, '2026-12-01T08:00:00Z'),
        ('local', 'user', 'Старо съобщение', null, '2026-12-01T08:01:00Z'),
        ('local', 'user', 'Колко бягах?', 'treniyor', '2026-12-01T09:00:00Z'),
        ('local', 'assistant', '5 км.', 'treniyor', '2026-12-01T09:00:05Z'),
        ('local', 'user', 'Ново съобщение', null, '2026-12-03T10:00:00Z'),
        ('local', 'assistant', 'Здрасти!', null, '2026-12-03T10:00:05Z'),
        ('друг', 'user', 'Чуждо', null, '2026-12-02T10:00:00Z')
    `);
    await db.execute(sql`
      insert into chat_starts (owner_id, chat, after_message_id, created_at)
      values ('local', '', 4, '2026-12-02T12:00:00Z')
    `);

    await migrateDatabase(database);

    const rows = await db.select().from(conversations).orderBy(conversations.id);
    const byOwnerChat = rows.map((row) => [row.ownerId, row.chat]);
    expect(byOwnerChat).toEqual(
      expect.arrayContaining([
        ["local", ""],
        ["local", ""],
        ["local", "treniyor"],
        ["друг", ""],
      ]),
    );
    expect(rows).toHaveLength(4);
    const messages = await db.select().from(chatMessages).orderBy(chatMessages.id);
    expect(messages).toHaveLength(7);
    const conversationOf = (text: string) =>
      messages.find((message) => message.text === text)?.conversationId;
    const main = rows.filter((row) => row.ownerId === "local" && row.chat === "");
    // Старото е в първия разговор на главния чат, новото е в последния (текущия).
    expect(conversationOf("Здравей, аз съм KOLEGA.")).toBe(main[0]?.id);
    expect(conversationOf("Старо съобщение")).toBe(main[0]?.id);
    expect(conversationOf("Ново съобщение")).toBe(main[1]?.id);
    expect(conversationOf("Здрасти!")).toBe(main[1]?.id);
    expect(conversationOf("Колко бягах?")).toBe(conversationOf("5 км."));
    expect(conversationOf("Чуждо")).not.toBe(main[0]?.id);
    expect(main[1]?.createdAt.toISOString()).toBe("2026-12-02T12:00:00.000Z");
    expect(main[1]?.updatedAt.toISOString()).toBe("2026-12-03T10:00:05.000Z");
    // Отметките вече ги няма: таблицата е махната.
    const left = await db.execute(sql`select to_regclass('chat_starts') as name`);
    expect((left as unknown as { rows: { name: unknown }[] }).rows[0]?.name).toBeNull();
  });

  it("отметка без съобщения след нея става празен текущ разговор", async () => {
    await migrateBeforeConversations(database, dir);
    await database.db.execute(sql`
      insert into chat_messages (owner_id, role, text, created_at)
      values ('local', 'user', 'Само старо', '2026-12-01T08:00:00Z')
    `);
    await database.db.execute(sql`
      insert into chat_starts (owner_id, chat, after_message_id) values ('local', '', 1)
    `);

    await migrateDatabase(database);

    const rows = await database.db.select().from(conversations).orderBy(conversations.id);
    expect(rows).toHaveLength(2);
    const [message] = await database.db.select().from(chatMessages);
    expect(message?.conversationId).toBe(rows[0]?.id);
  });
});

describe("разговори", () => {
  let database: Database;
  let dir: string;
  let coachId: string;

  beforeEach(async () => {
    database = await openDatabase("pglite://memory");
    await migrateDatabase(database);
    coachId = (await ensureSampleModule(database.db, LOCAL_OWNER)).moduleId;
    dir = await mkdtemp(join(tmpdir(), "kolega-conversations-"));
  });

  afterEach(async () => {
    // Заглавията на разговорите се правят на заден план: базата се затваря след тях.
    await titlesIdle();
    await database.close();
    await rm(dir, { recursive: true, force: true });
  });

  function appWith(
    answers: { kolega?: FakeReply[]; colleague?: FakeReply[] },
    title?: (userText: string) => string | Promise<string>,
  ) {
    const calls = { kolega: [] as FakeCall[], colleague: [] as FakeCall[] };
    const models = createModelLayer({
      models: {
        ...DEFAULT_MODELS,
        kolega: { provider: "kolega", model: "kolega" },
        colleague: { provider: "colleague", model: "colleague" },
      },
      providers: {
        kolega: createFakeProvider(
          { kolega: answers.kolega ?? [] },
          { calls: calls.kolega, ...(title ? { title } : {}) },
        ),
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
      extractor: fakeExtractor,
      now: () => TODAY,
    });
    const app = createApp({ db: database.db, models, now: () => TODAY, documents });
    return { app, calls, documents };
  }

  type App = ReturnType<typeof appWith>["app"];

  async function send(app: App, path: string, text: string): Promise<ChatMessage> {
    const response = await app.request(path, {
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

  async function open(app: App, path: string): Promise<ChatHistoryResponse> {
    const response = await app.request(path);
    expect(response.status).toBe(200);
    return (await response.json()) as ChatHistoryResponse;
  }

  async function startNew(app: App, path: string) {
    const response = await app.request(`${path}/new`, { method: "POST" });
    expect(response.status).toBe(200);
    return (await response.json()) as ChatHistoryResponse;
  }

  async function list(app: App) {
    // Заглавията се правят на заден план: списъкът се чете, когато са готови.
    await titlesIdle();
    const response = await app.request(`${MAIN}/razgovori`);
    expect(response.status).toBe(200);
    return ((await response.json()) as ChatConversationsResponse).conversations;
  }

  const texts = (messages: ChatMessage[]) => messages.map((message) => message.text);
  const seen = (entry: FakeCall | undefined) => JSON.stringify(entry?.options.prompt ?? null);
  const inConversation = (path: string, id: number) => `${path}?razgovor=${id}`;
  const messagesIn = (path: string, id: number) => `${path}/messages?razgovor=${id}`;

  it("„Нов разговор“ започва нов разговор, а старият остава в списъка и се отваря", async () => {
    const { app } = appWith({ kolega: ["Здрасти!", "Добро утро!"] });
    const first = await open(app, MAIN);
    expect(texts(first.messages)).toEqual([INTRO_MESSAGE]);
    const oldId = first.conversation?.id as number;
    await send(app, `${MAIN}/messages`, "Какво можеш да правиш?");

    const fresh = await startNew(app, MAIN);
    expect(fresh.messages).toEqual([]);
    expect(fresh.conversation?.id).not.toBe(oldId);
    expect(fresh.conversation?.current).toBe(true);
    // Втори „Нов разговор“ в празен разговор не започва още един.
    expect((await startNew(app, MAIN)).conversation?.id).toBe(fresh.conversation?.id);

    await send(app, `${MAIN}/messages`, "Нов ден.");

    const all = await list(app);
    expect(all.map((item) => [item.id, item.chat, item.current])).toEqual([
      [fresh.conversation?.id, null, true],
      [oldId, null, false],
    ]);
    const old = await open(app, inConversation(MAIN, oldId));
    expect(texts(old.messages)).toEqual([INTRO_MESSAGE, "Какво можеш да правиш?", "Здрасти!"]);
    expect(old.conversation).toMatchObject({ id: oldId, current: false });
    expect(texts((await open(app, MAIN)).messages)).toEqual(["Нов ден.", "Добро утро!"]);
  });

  it("в стар разговор се пише, а моделът вижда само неговите съобщения", async () => {
    const { app, calls } = appWith({ kolega: ["Първи отговор.", "Втори отговор.", "Пак тук."] });
    await open(app, MAIN);
    await send(app, `${MAIN}/messages`, "Старата тема");
    const oldId = (await open(app, MAIN)).conversation?.id as number;
    await startNew(app, MAIN);
    await send(app, `${MAIN}/messages`, "Новата тема");

    const reply = await send(app, messagesIn(MAIN, oldId), "Още за старата");

    expect(reply.text).toBe("Пак тук.");
    const prompt = seen(calls.kolega.at(-1));
    expect(prompt).toContain("Старата тема");
    expect(prompt).toContain("Още за старата");
    expect(prompt).not.toContain("Новата тема");
    expect(texts((await open(app, inConversation(MAIN, oldId))).messages).slice(-2)).toEqual([
      "Още за старата",
      "Пак тук.",
    ]);
    // Текущият разговор не се пипа, а старият е най-горе в списъка: в него е писано последно.
    expect(texts((await open(app, MAIN)).messages)).toEqual(["Новата тема", "Втори отговор."]);
    expect((await list(app))[0]).toMatchObject({ id: oldId, current: false });
  });

  it("в стар разговор на колега отговаря колегата само от този разговор", async () => {
    const { app, calls } = appWith({ colleague: ["Едно.", "Две.", "Три."] });
    const chat = `${MAIN}/kolegi/${coachId}`;
    await send(app, `${chat}/messages`, "Бягане в понеделник");
    const oldId = (await open(app, chat)).conversation?.id as number;
    await startNew(app, chat);
    await send(app, `${chat}/messages`, "Плуване в сряда");

    await send(app, messagesIn(chat, oldId), "Колко беше?");

    const prompt = seen(calls.colleague.at(-1));
    expect(prompt).toContain("Бягане в понеделник");
    expect(prompt).not.toContain("Плуване в сряда");
    const all = await list(app);
    expect(all.filter((item) => item.chat === coachId)).toHaveLength(2);
  });

  it("след „Нов разговор“ проверката за готов документ не вижда съобщенията от стария", async () => {
    const { app } = appWith({ kolega: ["Здрасти!"] });
    await open(app, MAIN);
    await send(app, `${MAIN}/messages`, "Старо");
    const oldId = (await open(app, MAIN)).conversation?.id as number;
    await startNew(app, MAIN);

    const processing = async (query = "") =>
      (await (await app.request(`/api/documents/processing${query}`)).json()) as {
        lastMessageId: number | null;
      };
    // Иначе чатът мисли, че е дошло ново съобщение, и се зарежда наново, докато пишеш.
    expect((await processing()).lastMessageId).toBeNull();
    expect((await processing(`?razgovor=${oldId}`)).lastMessageId).not.toBeNull();
  });

  it("чужд или непознат разговор: 404", async () => {
    const { app } = appWith({});
    const chat = `${MAIN}/kolegi/${coachId}`;
    await open(app, MAIN);
    const mainId = (await open(app, MAIN)).conversation?.id as number;
    // Разговорът е от главния чат, не от чата на колегата.
    expect((await app.request(inConversation(chat, mainId))).status).toBe(404);
    expect((await app.request(inConversation(MAIN, 999))).status).toBe(404);
    expect((await app.request(`${MAIN}?razgovor=abc`)).status).toBe(404);
    const response = await app.request(messagesIn(MAIN, 999), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "здрасти" }),
    });
    expect(response.status).toBe(404);
    expect(await database.db.select().from(chatMessages)).toHaveLength(1);
  });

  it("заглавието идва от модела след първия отговор, а дотогава се вижда началото на съобщението", async () => {
    const { app, calls } = appWith({ kolega: ["Ето план за седмицата."] });
    await open(app, MAIN);
    const before = await list(app);
    // Само с представянето разговорът още няма какво да покаже.
    expect(before).toEqual([]);

    const text = "Направи ми план за бягане до май, моля";
    await send(app, `${MAIN}/messages`, text);

    const [item] = await list(app);
    expect(item?.title).toBe(fakeTitle(text));
    expect(item?.title).toBe("Направи ми план за");
    expect(item?.preview).toBe(text);
    // Заглавието не взима отговор от опашката на модела.
    expect(calls.kolega).toHaveLength(1);
  });

  it("отговорът свършва, без да чака заглавието, а то идва в списъка после", async () => {
    let release: (title: string) => void = () => {};
    const late = new Promise<string>((resolve) => {
      release = resolve;
    });
    const { app } = appWith({ kolega: ["Готово."] }, () => late);
    await open(app, MAIN);

    // Потокът свършва, докато заглавието още чака модела.
    const reply = await send(app, `${MAIN}/messages`, "Сметки за ток");
    expect(reply.text).toBe("Готово.");
    const waiting = await app.request(`${MAIN}/razgovori`);
    const [before] = ((await waiting.json()) as ChatConversationsResponse).conversations;
    expect(before).toMatchObject({ title: null, preview: "Сметки за ток" });

    release("Сметките за ток");
    const [after] = await list(app);
    expect(after?.title).toBe("Сметките за ток");
  });

  it("без заглавие от модела остава началото на първото съобщение", async () => {
    const { app } = appWith({ kolega: [{ text: "Започвам", error: "Моделът падна." }] });
    await open(app, MAIN);
    const response = await app.request(`${MAIN}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "Разходи за ноември" }),
    });
    await response.text();
    const [item] = await list(app);
    expect(item).toMatchObject({ title: null, preview: "Разходи за ноември" });
  });

  it("заглавието се чисти от кавички и точка", () => {
    expect(cleanTitle("„План за бягане“.")).toBe("План за бягане");
    expect(cleanTitle("**Бюджет**\nи още ред")).toBe("Бюджет");
    expect(cleanTitle("  ")).toBeNull();
  });

  it("чакащо предложение в стар разговор се вижда там и се приема (#181)", async () => {
    const teacher = await loadModuleSpec(database.db, {
      ownerId: LOCAL_OWNER,
      markdown: ORGANIZER.replaceAll("Организатор", "Учител").replace(
        "name: събитие",
        "name: тема",
      ),
    });
    await loadModuleSpec(database.db, { ownerId: LOCAL_OWNER, markdown: ORGANIZER });
    const fields = { дата: "2026-12-05", час: "18:00", заглавие: "учене" };
    const { app } = appWith({
      colleague: [
        {
          toolCalls: [
            {
              toolName: PROPOSE_TOOL,
              input: { colleague: "Организатор", type: "събитие", fields },
            },
          ],
        },
        "Предлагам учене в петък.",
      ],
    });
    const chat = `${MAIN}/kolegi/${teacher.moduleId}`;
    const reply = await send(app, `${chat}/messages`, "Кога да уча?");
    const proposalId = reply.proposals?.[0]?.id as number;
    const oldId = (await open(app, chat)).conversation?.id as number;
    await startNew(app, chat);

    const old = await open(app, inConversation(chat, oldId));
    expect(old.messages.at(-1)?.proposals?.[0]).toMatchObject({
      id: proposalId,
      status: "pending",
    });
    const decided = await app.request(`${MAIN}/proposals/${proposalId}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ decision: "accept" }),
    });
    expect(decided.status).toBe(200);
    expect(((await decided.json()) as ChatProposalResponse).proposal.status).toBe("accepted");
    const after = await open(app, inConversation(chat, oldId));
    expect(after.messages.at(-1)?.proposals?.[0]?.status).toBe("accepted");
  });

  it("въпросът за документ остава в своя разговор и се отговаря там (#182)", async () => {
    await loadModuleSpec(database.db, { ownerId: LOCAL_OWNER, markdown: FINANCES });
    // KOLEGA не предлага колега: моделът му не отговаря на предложението.
    const { app, documents } = appWith({ kolega: [] });
    await open(app, MAIN);
    const form = new FormData();
    form.append(
      "file",
      new File([new TextEncoder().encode("Сметка за ток: 80 лв.")], "smetka.txt"),
    );
    const uploadedResponse = await app.request("/api/documents", { method: "POST", body: form });
    expect(uploadedResponse.status).toBe(201);
    const uploaded = (await uploadedResponse.json()) as DocumentUploadResponse;
    expect(uploaded.messages.at(-1)?.choices).toContain("Финанси");
    const oldId = (await open(app, MAIN)).conversation?.id as number;
    await startNew(app, MAIN);

    // В новия разговор изборът не е отговор на въпроса: там няма въпрос.
    const [stored] = await database.db.select().from(documentsTable);
    expect(stored?.conversationId).toBe(oldId);

    const answer = await send(app, messagesIn(MAIN, oldId), "Финанси");
    await documents.idle();

    expect(answer.colleague?.name).toBe("Финанси");
    expect(answer.text).toBe(t.documents.received("smetka.txt"));
    const old = await open(app, inConversation(MAIN, oldId));
    expect(texts(old.messages)).toContain(t.documents.ready("smetka.txt"));
    expect((await open(app, MAIN)).messages).toEqual([]);
  });
});
