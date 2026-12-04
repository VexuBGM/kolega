import type {
  ChatHistoryResponse,
  ChatMessage,
  ChatProposalResponse,
  ChatStreamEvent,
} from "@kolega/shared";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../app.ts";
import { openDataEntry } from "../data/entry.ts";
import { onRecordChange, type RecordEvent } from "../data/events.ts";
import { type Database, migrateDatabase, openDatabase } from "../db/client.ts";
import { LOCAL_OWNER } from "../db/owner.ts";
import { chatMessages, proposals, records } from "../db/schema.ts";
import { t } from "../i18n/bg.ts";
import { DEFAULT_MODELS } from "../models/config.ts";
import { createFakeProvider, type FakeCall, type FakeReply } from "../models/fake.ts";
import { createModelLayer } from "../models/layer.ts";
import { loadModuleSpec } from "../modules/store.ts";
import { decideProposal, PROPOSE_TOOL } from "./proposals.ts";

const TEACHER = `---
name: Учител
description: Помага ти да учиш за изпитите.
recordTypes:
  - name: тема
    fields:
      - { name: заглавие, type: text, required: true }
---

# Предназначение

- Да се подготвя добре за изпитите.

# Инструкции

Помагай на потребителя да планира ученето.
`;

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

const TODAY = new Date(2026, 11, 1, 18, 30);
const STUDY = { дата: "2026-12-03", час: "18:00", заглавие: "учене за изпита" };
const PROPOSE = {
  toolCalls: [
    {
      toolName: PROPOSE_TOOL,
      input: { colleague: "Организатор", type: "събитие", fields: STUDY },
    },
  ],
};
const PROPOSED_TEXT = "Предлагам ти учене в четвъртък от 18:00. Приеми го, ако ти става.";

describe("предложения между колегите", () => {
  let database: Database;
  let teacherId: string;
  let organizerId: string;

  beforeEach(async () => {
    database = await openDatabase("pglite://memory");
    await migrateDatabase(database);
    const add = async (markdown: string) =>
      (await loadModuleSpec(database.db, { ownerId: LOCAL_OWNER, markdown })).moduleId;
    teacherId = await add(TEACHER);
    organizerId = await add(ORGANIZER);
    // Учителят е активен: последният отговор е негов.
    await database.db.insert(chatMessages).values([
      { ownerId: LOCAL_OWNER, role: "user", text: "Здравей" },
      { ownerId: LOCAL_OWNER, role: "assistant", text: "Здрасти, тук съм.", moduleId: teacherId },
    ]);
  });

  afterEach(async () => {
    await database.close();
  });

  /** Приложение с фалшив модел за колегите. Всяко извикване на модел се записва в `calls`. */
  function appWith(colleague: FakeReply[], kolega: FakeReply[] = []) {
    const calls: FakeCall[] = [];
    const models = createModelLayer({
      models: {
        ...DEFAULT_MODELS,
        kolega: { provider: "fake", model: "kolega" },
        colleague: { provider: "fake", model: "colleague" },
      },
      providers: { fake: createFakeProvider({ colleague, kolega }, { calls }) },
    });
    const app = createApp({ db: database.db, models, now: () => TODAY });
    return { app, calls };
  }

  type App = ReturnType<typeof appWith>["app"];

  async function send(app: App, text: string): Promise<ChatMessage> {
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

  async function history(app: App) {
    const response = await app.request("/api/chat");
    return ((await response.json()) as ChatHistoryResponse).messages;
  }

  function decide(app: App, id: number, decision: "accept" | "decline") {
    return app.request(`/api/chat/proposals/${id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ decision }),
    });
  }

  async function organizerEvents() {
    const entry = await openDataEntry(database.db, {
      ownerId: LOCAL_OWNER,
      moduleId: organizerId,
    });
    return (await entry.list({ type: "събитие" })).records;
  }

  const systemOf = (call: FakeCall | undefined) => String(call?.options.prompt[0]?.content);

  function toolResults(call: FakeCall | undefined) {
    return (call?.options.prompt ?? [])
      .filter((message) => message.role === "tool")
      .flatMap((message) => message.content)
      .filter((part) => part.type === "tool-result")
      .map((part) => part.output);
  }

  it("„планирай ми учене за изпита“: карта за Организатора, а след „Приеми“ събитието е при него и в панела му", async () => {
    const { app } = appWith([PROPOSE, PROPOSED_TEXT]);

    const reply = await send(app, "планирай ми учене за изпита");

    expect(reply).toMatchObject({
      colleague: { id: teacherId, name: "Учител" },
      text: PROPOSED_TEXT,
      proposals: [
        {
          from: "Учител",
          to: "Организатор",
          type: "събитие",
          fields: STUDY,
          status: "pending",
        },
      ],
    });
    // Преди решението нищо не е записано.
    expect(await organizerEvents()).toEqual([]);

    const changes: RecordEvent[] = [];
    const stop = onRecordChange((event) => changes.push(event));
    const id = reply.proposals?.[0]?.id as number;
    const response = await decide(app, id, "accept");
    stop();

    expect(response.status).toBe(200);
    expect(((await response.json()) as ChatProposalResponse).proposal.status).toBe("accepted");
    const [record, ...rest] = await organizerEvents();
    expect(rest).toEqual([]);
    expect(record?.fields).toEqual(STUDY);
    // Записът е на Организатора, а в историята авторът е „прието предложение“.
    const entry = await openDataEntry(database.db, {
      ownerId: LOCAL_OWNER,
      moduleId: organizerId,
    });
    expect((await entry.history(record?.id as string)).map((change) => change.author)).toEqual([
      "proposal",
    ]);
    // Отвореният панел на Организатора научава за новия запис и го вижда през своите tools.
    expect(changes).toEqual([
      { ownerId: LOCAL_OWNER, moduleId: organizerId, recordId: record?.id, action: "create" },
    ]);
    const panel = await app.request(`/api/modules/${organizerId}/panel/tools`, {
      method: "POST",
      body: JSON.stringify({ name: "records_list", arguments: { type: "събитие" } }),
    });
    expect(JSON.stringify(await panel.json())).toContain("учене за изпита");
  });

  it("след „Откажи“ нищо не се записва", async () => {
    const { app } = appWith([PROPOSE, PROPOSED_TEXT]);
    const reply = await send(app, "планирай ми учене за изпита");

    const response = await decide(app, reply.proposals?.[0]?.id as number, "decline");

    expect(response.status).toBe(200);
    expect(((await response.json()) as ChatProposalResponse).proposal.status).toBe("declined");
    expect(await organizerEvents()).toEqual([]);
  });

  it("при „Приеми“ не се вика модел", async () => {
    const { app, calls } = appWith([PROPOSE, PROPOSED_TEXT]);
    const reply = await send(app, "планирай ми учене за изпита");
    const before = calls.length;

    expect((await decide(app, reply.proposals?.[0]?.id as number, "accept")).status).toBe(200);

    expect(calls.length).toBe(before);
    expect(await organizerEvents()).toHaveLength(1);
  });

  it("предложение, което не отговаря на типа запис на собственика, се отказва веднага и колегата получава грешката", async () => {
    const wrong = {
      toolCalls: [
        {
          toolName: PROPOSE_TOOL,
          // Липсва задължителният час, а „място“ не е поле на събитието.
          input: {
            colleague: "Организатор",
            type: "събитие",
            fields: { дата: "2026-12-03", заглавие: "учене", място: "библиотека" },
          },
        },
      ],
    };
    const { app, calls } = appWith([wrong, "Не успях да го предложа."]);

    const reply = await send(app, "планирай ми учене за изпита");

    const [result] = toolResults(calls[1]);
    if (result?.type !== "error-text") {
      throw new Error(`Колегата не получи грешка: ${JSON.stringify(result)}`);
    }
    expect(result.value).toContain("Записът не е приет");
    expect(result.value).toContain("„час“: Полето е задължително.");
    expect(result.value).toContain("„място“");
    expect(reply.proposals).toBeUndefined();
    expect(await database.db.select().from(proposals)).toEqual([]);
  });

  it.each([
    ["accept", "прието"],
    ["decline", "отказано"],
  ] as const)(
    "след „%s“ следващия път Учителят научава, че предложението е %s, само веднъж",
    async (decision, word) => {
      const { app, calls } = appWith([PROPOSE, PROPOSED_TEXT, "Добре.", "Пак добре."]);
      const reply = await send(app, "планирай ми учене за изпита");
      // Преди решението няма какво да научи.
      expect(systemOf(calls[0])).not.toContain("Предложението ти");
      await decide(app, reply.proposals?.[0]?.id as number, decision);

      await send(app, "а какво още да уча");
      await send(app, "благодаря");

      const line = `Предложението ти „събитие: дата 2026-12-03, час 18:00, заглавие учене за изпита“ към Организатор е ${word}.`;
      expect(systemOf(calls[2])).toContain(line);
      expect(systemOf(calls[3])).not.toContain("Предложението ти");
    },
  );

  it("картата остава в историята със състоянието си след презареждане и не се приема два пъти", async () => {
    const { app } = appWith([PROPOSE, PROPOSED_TEXT]);
    const reply = await send(app, "планирай ми учене за изпита");
    const id = reply.proposals?.[0]?.id as number;

    expect((await history(app)).at(-1)?.proposals?.[0]?.status).toBe("pending");
    expect((await decide(app, id, "accept")).status).toBe(200);

    const reloaded = (await history(app)).at(-1);
    expect(reloaded?.text).toBe(PROPOSED_TEXT);
    expect(reloaded?.proposals).toEqual([
      expect.objectContaining({ id, to: "Организатор", status: "accepted" }),
    ]);
    // Второ „Приеми“ и късно „Откажи“ не минават и не пишат втори път.
    expect((await decide(app, id, "accept")).status).toBe(409);
    expect((await decide(app, id, "decline")).status).toBe(409);
    expect(await organizerEvents()).toHaveLength(1);
    expect((await history(app)).at(-1)?.proposals?.[0]?.status).toBe("accepted");
  });

  it("предложение на друг собственик дава not_found и нищо не се записва", async () => {
    const [row] = await database.db
      .insert(proposals)
      .values({
        ownerId: "друг-собственик",
        fromModuleId: teacherId,
        toModuleId: organizerId,
        type: "събитие",
        fields: STUDY,
        messageId: 2,
      })
      .returning();
    const id = row?.id as number;

    await expect(decideProposal(database.db, LOCAL_OWNER, id, "accept")).rejects.toMatchObject({
      code: "not_found",
    });
    expect((await decide(appWith([]).app, id, "decline")).status).toBe(404);

    const [after] = await database.db.select().from(proposals).where(eq(proposals.id, id));
    expect(after).toMatchObject({ status: "pending", decidedAt: null, recordId: null });
    expect(await organizerEvents()).toEqual([]);
  });

  it("колега в кошчето не получава предложения: няма го в tool-а и приемане не записва при него", async () => {
    const { app, calls } = appWith([PROPOSE, PROPOSED_TEXT, "Организаторът вече го няма."]);
    const reply = await send(app, "планирай ми учене за изпита");
    const id = reply.proposals?.[0]?.id as number;

    const trashed = await app.request("/api/trash", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ moduleId: organizerId }),
    });
    expect(trashed.ok).toBe(true);

    // Вече направеното предложение не се приема и остава да чака.
    expect((await decide(app, id, "accept")).status).toBe(422);
    expect((await history(app)).at(-1)?.proposals?.[0]?.status).toBe("pending");
    const rows = await database.db.select().from(records);
    expect(rows).toEqual([]);
    // Ново предложение към него не може да се направи: Учителят няма на кого да предлага.
    await send(app, "и още едно учене");
    const tools = (calls[2]?.options.tools ?? []).map((tool) => tool.name);
    expect(tools).not.toContain(PROPOSE_TOOL);
  });

  it("в отделния чат на Учителя предложението работи като в главния", async () => {
    const { app } = appWith([PROPOSE, PROPOSED_TEXT]);
    const response = await app.request(`/api/chat/kolegi/${teacherId}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "планирай ми учене за изпита" }),
    });
    expect(response.status).toBe(200);
    await response.text();

    const own = (await (await app.request(`/api/chat/kolegi/${teacherId}`)).json()) as {
      messages: ChatMessage[];
    };
    const card = own.messages.at(-1)?.proposals?.[0];
    expect(card).toMatchObject({ from: "Учител", to: "Организатор", status: "pending" });
    expect((await decide(app, card?.id as number, "accept")).status).toBe(200);
    expect(await organizerEvents()).toHaveLength(1);
  });

  async function newChat(app: App, path = "/api/chat") {
    const response = await app.request(`${path}/new`, { method: "POST" });
    expect(response.status).toBe(200);
    return ((await response.json()) as ChatHistoryResponse).messages;
  }

  it("след „Нов разговор“ чакащото предложение е в новия разговор и може да се приеме (#181)", async () => {
    const { app } = appWith([PROPOSE, PROPOSED_TEXT]);
    const reply = await send(app, "планирай ми учене за изпита");
    const id = reply.proposals?.[0]?.id as number;

    const fresh = await newChat(app);

    expect(fresh).toEqual([
      expect.objectContaining({
        role: "assistant",
        text: t.proposal.stillPending(1),
        colleague: null,
        proposals: [expect.objectContaining({ id, to: "Организатор", status: "pending" })],
      }),
    ]);
    expect(await history(app)).toEqual(fresh);
    expect((await decide(app, id, "accept")).status).toBe(200);
    expect(await organizerEvents()).toHaveLength(1);
    expect((await history(app))[0]?.proposals?.[0]?.status).toBe("accepted");
  });

  it("след „Нов разговор“ с чакащо предложение на следващото съобщение отговаря KOLEGA", async () => {
    const { app } = appWith([PROPOSE, PROPOSED_TEXT], ["Тук съм, KOLEGA."]);
    await send(app, "планирай ми учене за изпита");
    await newChat(app);

    const reply = await send(app, "здравей");

    expect(reply).toMatchObject({ text: "Тук съм, KOLEGA.", colleague: null });
  });

  it("две чакащи предложения от едно съобщение минават заедно, с текст за повече от едно", async () => {
    const { app } = appWith([
      { toolCalls: [...PROPOSE.toolCalls, ...PROPOSE.toolCalls] },
      PROPOSED_TEXT,
    ]);
    await send(app, "планирай ми учене за изпита");

    const fresh = await newChat(app);

    expect(fresh).toHaveLength(1);
    expect(fresh[0]?.text).toBe(t.proposal.stillPending(2));
    expect(fresh[0]?.proposals?.map((card) => card.status)).toEqual(["pending", "pending"]);
  });

  it("решено предложение остава в стария разговор, а новият е празен", async () => {
    const { app } = appWith([PROPOSE, PROPOSED_TEXT]);
    const reply = await send(app, "планирай ми учене за изпита");
    expect((await decide(app, reply.proposals?.[0]?.id as number, "decline")).status).toBe(200);

    expect(await newChat(app)).toEqual([]);
  });

  it("чакащо предложение от отделния чат на Учителя минава в неговия нов разговор, не в главния", async () => {
    const { app } = appWith([PROPOSE, PROPOSED_TEXT]);
    const path = `/api/chat/kolegi/${teacherId}`;
    const response = await app.request(`${path}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "планирай ми учене за изпита" }),
    });
    await response.text();

    expect(await newChat(app)).toEqual([]);
    const fresh = await newChat(app, path);
    expect(fresh).toHaveLength(1);
    expect(fresh[0]?.proposals?.[0]).toMatchObject({ to: "Организатор", status: "pending" });
  });

  it("непознато предложение е 404, а невалидно решение е 400", async () => {
    const { app } = appWith([]);
    expect((await decide(app, 999, "accept")).status).toBe(404);
    const bad = await app.request("/api/chat/proposals/1", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ decision: "може би" }),
    });
    expect(bad.status).toBe(400);
  });
});
