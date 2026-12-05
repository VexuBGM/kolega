import type { ChatHistoryResponse, ChatStreamEvent } from "@kolega/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../app.ts";
import { BUILD_TOOL } from "../builder/names.ts";
import { type Database, migrateDatabase, openDatabase } from "../db/client.ts";
import { LOCAL_OWNER } from "../db/owner.ts";
import { chatMessages, userSettings } from "../db/schema.ts";
import { REMEMBER_TOOL } from "../memory/agent-memory.ts";
import { DEFAULT_MODELS } from "../models/config.ts";
import { createFakeProvider, type FakeAnswer, type FakeCall } from "../models/fake.ts";
import { createModelLayer } from "../models/layer.ts";
import { DEFAULT_VOICE, VOICE_SETTING } from "./kolega.ts";
import { addMessage } from "./store.ts";
import { titlesIdle } from "./titles.ts";

const EXAMPLES = ["Треньор", "Финанси", "Организатор"];

describe("чат с KOLEGA", () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase("pglite://memory");
    await migrateDatabase(database);
  });

  afterEach(async () => {
    // Заглавията на разговорите се правят на заден план: базата се затваря след тях.
    await titlesIdle();
    await database.close();
  });

  /** Приложението с фалшив модел за ролята на KOLEGA. Само тя има зададени отговори. */
  function appWith(answers: FakeAnswer[]) {
    const calls: FakeCall[] = [];
    const models = createModelLayer({
      models: { ...DEFAULT_MODELS, kolega: { provider: "fake", model: "kolega" } },
      providers: { fake: createFakeProvider({ kolega: answers }, { calls }) },
    });
    return { app: createApp({ db: database.db, models }), calls };
  }

  type App = ReturnType<typeof appWith>["app"];

  async function history(app: App) {
    const response = await app.request("/api/chat");
    expect(response.status).toBe(200);
    return ((await response.json()) as ChatHistoryResponse).messages;
  }

  /** Чете отговора на части и връща събитията, както и на колко парчета са дошли по мрежата. */
  async function events(response: Response) {
    expect(response.status).toBe(200);
    const reader = response.body?.getReader();
    if (!reader) {
      throw new Error("Отговорът няма тяло.");
    }
    const decoder = new TextDecoder();
    let text = "";
    let networkChunks = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      networkChunks += 1;
      text += decoder.decode(value, { stream: true });
    }
    const list = text
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => JSON.parse(line) as ChatStreamEvent);
    return { list, networkChunks };
  }

  function send(app: App, text: string) {
    return app.request("/api/chat/messages", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text }),
    });
  }

  function retry(app: App) {
    return app.request("/api/chat/retry", { method: "POST" });
  }

  function textOf(list: ChatStreamEvent[]) {
    return list.map((event) => (event.type === "text-delta" ? event.text : "")).join("");
  }

  describe("първо отваряне", () => {
    it("при празна база KOLEGA се представя с 3 примера за колеги", async () => {
      const { app, calls } = appWith([]);

      const messages = await history(app);

      expect(messages).toHaveLength(1);
      expect(messages[0]?.role).toBe("assistant");
      expect(messages[0]?.text).toContain("KOLEGA");
      for (const example of EXAMPLES) {
        expect(messages[0]?.text).toContain(example);
      }
      // Представянето е готов текст: не струва извикване на модел.
      expect(calls).toHaveLength(0);
    });

    it("при втора посета представянето не се повтаря", async () => {
      const { app } = appWith([]);

      const first = await history(app);
      const second = await history(app);

      expect(second).toEqual(first);
      expect(second).toHaveLength(1);
    });

    it("две отваряния едновременно дават едно представяне", async () => {
      const { app } = appWith([]);

      await Promise.all([history(app), history(app), history(app), history(app)]);

      expect(await history(app)).toHaveLength(1);
    });

    it("не се представя пак, след като вече има разговор", async () => {
      const { app } = appWith(["Здрасти!"]);
      await history(app);
      await events(await send(app, "Здравей"));

      const messages = await history(app);

      expect(messages.map((message) => message.role)).toEqual(["assistant", "user", "assistant"]);
    });
  });

  describe("съобщение и отговор", () => {
    it("отговорът идва на части и накрая е записан цял", async () => {
      const answer = "Небето е синьо, защото въздухът разсейва най-силно синята светлина.";
      const { app } = appWith([answer]);

      const { list, networkChunks } = await events(await send(app, "Защо небето е синьо?"));

      expect(list[0]).toMatchObject({
        type: "user-message",
        message: { role: "user", text: "Защо небето е синьо?" },
      });
      const deltas = list.filter((event) => event.type === "text-delta");
      expect(deltas.length).toBeGreaterThan(1);
      expect(textOf(list)).toBe(answer);
      const last = list.at(-1);
      expect(last).toMatchObject({ type: "done", message: { role: "assistant", text: answer } });
      // Парчетата тръгват към браузъра, докато моделът още пише, а не накуп накрая.
      expect(networkChunks).toBeGreaterThan(1);
    });

    it("след презареждане разговорът е същият", async () => {
      const { app } = appWith(["Първи отговор.", "Втори отговор."]);
      await history(app);
      await events(await send(app, "Първи въпрос"));
      await events(await send(app, "Втори въпрос"));

      const messages = await history(app);

      expect(messages.map((message) => [message.role, message.text]).slice(1)).toEqual([
        ["user", "Първи въпрос"],
        ["assistant", "Първи отговор."],
        ["user", "Втори въпрос"],
        ["assistant", "Втори отговор."],
      ]);
      expect(await history(app)).toEqual(messages);
      for (const message of messages) {
        expect(Number.isNaN(Date.parse(message.createdAt))).toBe(false);
      }
    });

    it("всеки ред в базата има собственик", async () => {
      const { app } = appWith(["Здрасти!"]);
      await history(app);
      await events(await send(app, "Здравей"));

      const rows = await database.db.select().from(chatMessages);

      expect(rows).toHaveLength(3);
      for (const row of rows) {
        expect(row.ownerId).toBe(LOCAL_OWNER);
      }
    });

    it("чужди редове не се виждат в разговора", async () => {
      const { app } = appWith([]);
      await addMessage(database.db, "друг", "user", "чуждо съобщение");

      const messages = await history(app);

      expect(messages.map((message) => message.text)).not.toContain("чуждо съобщение");
      // За този собственик базата е празна, затова KOLEGA се представя.
      expect(messages).toHaveLength(1);
    });

    it("празно съобщение се отказва и нищо не се записва", async () => {
      const { app, calls } = appWith([]);

      const response = await send(app, "   ");

      expect(response.status).toBe(400);
      expect(await database.db.select().from(chatMessages)).toHaveLength(0);
      expect(calls).toHaveLength(0);
    });
  });

  describe("какво вижда моделът", () => {
    it("получава целия разговор дотук", async () => {
      const { app, calls } = appWith(["Първи отговор.", "Втори отговор."]);
      await history(app);
      await events(await send(app, "Първи въпрос"));
      await events(await send(app, "Втори въпрос"));

      const prompt = calls[1]?.options.prompt ?? [];
      const turns = prompt
        .filter((message) => message.role !== "system")
        .map((message) => [message.role, JSON.stringify(message.content)]);

      expect(turns.map(([role]) => role)).toEqual(["user", "assistant", "user"]);
      expect(turns[0]?.[1]).toContain("Първи въпрос");
      expect(turns[1]?.[1]).toContain("Първи отговор.");
      expect(turns[2]?.[1]).toContain("Втори въпрос");
    });

    it("инструкциите искат български и носят гласа по подразбиране", async () => {
      const { app, calls } = appWith(["Здрасти!"]);
      await events(await send(app, "Здравей"));

      const system = calls[0]?.options.prompt[0];

      expect(system?.role).toBe("system");
      expect(String(system?.content)).toContain("български");
      expect(String(system?.content)).toContain(DEFAULT_VOICE);
      expect(DEFAULT_VOICE).toContain("„ти“");
    });

    it("гласът е настройка на потребителя в базата, не текст в кода", async () => {
      const { app, calls } = appWith(["Добър ден!"]);
      await database.db.insert(userSettings).values([
        { ownerId: LOCAL_OWNER, key: VOICE_SETTING, value: "Говори на „Вие“, официално." },
        { ownerId: "друг", key: VOICE_SETTING, value: "Говори на шега." },
      ]);

      await events(await send(app, "Здравейте"));

      const system = String(calls[0]?.options.prompt[0]?.content);
      expect(system).toContain("Говори на „Вие“, официално.");
      expect(system).not.toContain(DEFAULT_VOICE);
      expect(system).not.toContain("Говори на шега.");
    });

    it("KOLEGA отговаря сам: само с tools за паметта и строенето, без принудително извикване", async () => {
      const { app, calls } = appWith(["Здрасти!"]);
      await events(await send(app, "Здравей"));

      expect((calls[0]?.options.tools ?? []).map((tool) => tool.name)).toEqual([
        REMEMBER_TOOL,
        BUILD_TOOL,
      ]);
      expect(calls[0]?.options.toolChoice?.type ?? "auto").toBe("auto");
    });
  });

  describe("грешка от модела", () => {
    it("казва, че има грешка, и пази съобщението на потребителя", async () => {
      const { app } = appWith([{ text: "Започвам да", error: "моделът е претоварен" }]);
      await history(app);

      const { list } = await events(await send(app, "Защо небето е синьо?"));

      expect(list[0]?.type).toBe("user-message");
      expect(list.at(-1)).toEqual({ type: "error" });
      expect(list.some((event) => event.type === "done")).toBe(false);
      // Причината остава в сървъра: към браузъра не тръгва текст от доставчика.
      expect(JSON.stringify(list)).not.toContain("претоварен");

      const messages = await history(app);
      expect(messages.map((message) => [message.role, message.text]).slice(1)).toEqual([
        ["user", "Защо небето е синьо?"],
      ]);
    });

    it("повторният опит отговаря на същото съобщение, без да го дублира", async () => {
      const { app, calls } = appWith([{ error: "моделът е претоварен" }, "Заради разсейването."]);
      await history(app);
      await events(await send(app, "Защо небето е синьо?"));

      const { list } = await events(await retry(app));

      expect(list.some((event) => event.type === "user-message")).toBe(false);
      expect(textOf(list)).toBe("Заради разсейването.");
      expect(list.at(-1)).toMatchObject({ type: "done" });
      const messages = await history(app);
      expect(messages.map((message) => [message.role, message.text]).slice(1)).toEqual([
        ["user", "Защо небето е синьо?"],
        ["assistant", "Заради разсейването."],
      ]);
      // Вторият опит праща на модела същия въпрос.
      expect(JSON.stringify(calls[1]?.options.prompt)).toContain("Защо небето е синьо?");
    });

    it("сгрешени извиквания на tool и след поправките: казва причината и пази съобщението", async () => {
      const wrong = { toolCalls: [{ toolName: "izmislen_tool", input: { a: 1 } }] };
      const { app, calls } = appWith([wrong, wrong, wrong, wrong]);
      await history(app);

      const { list } = await events(await send(app, "Запиши тренировка"));

      expect(list.at(-1)).toEqual({ type: "error", reason: "tool-calls" });
      // Подробностите остават в сървъра.
      expect(JSON.stringify(list)).not.toContain("izmislen_tool");
      expect(calls).toHaveLength(3);
      const messages = await history(app);
      expect(messages.map((message) => [message.role, message.text]).slice(1)).toEqual([
        ["user", "Запиши тренировка"],
      ]);
    });

    it("липсващ ключ за модела също е грешка, която не губи съобщението", async () => {
      const app = createApp({ db: database.db });

      const { list } = await events(await send(app, "Здравей"));

      expect(list.map((event) => event.type)).toEqual(["user-message", "error"]);
      const rows = await database.db.select().from(chatMessages);
      expect(rows.map((row) => row.text)).toEqual(["Здравей"]);
    });

    it("повторен опит без чакащо съобщение се отказва", async () => {
      const { app, calls } = appWith(["Здрасти!"]);
      await history(app);

      expect((await retry(app)).status).toBe(409);

      await events(await send(app, "Здравей"));
      expect((await retry(app)).status).toBe(409);
      expect(calls).toHaveLength(1);
    });
  });
});
