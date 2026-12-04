import type { ChatHistoryResponse, ChatStreamEvent } from "@kolega/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../app.ts";
import { CHANGE_TOOL, REVERT_TOOL } from "../builder/change.ts";
import { BUILD_TOOL } from "../builder/names.ts";
import { openDataEntry } from "../data/entry.ts";
import { type Database, migrateDatabase, openDatabase } from "../db/client.ts";
import { LOCAL_OWNER } from "../db/owner.ts";
import { recordChanges, records } from "../db/schema.ts";
import { REMEMBER_TOOL } from "../memory/agent-memory.ts";
import { DEFAULT_MODELS } from "../models/config.ts";
import { createFakeProvider, type FakeCall, type FakeReply } from "../models/fake.ts";
import { createModelLayer } from "../models/layer.ts";
import { ensureSampleModule, loadModuleSpec } from "../modules/store.ts";
import { ASK_TOOL, DESCRIBE_TOOL } from "./ask.ts";
import { HANDOFF_TOOL, RETURN_TOOL } from "./colleagues.ts";
import { PROPOSE_TOOL } from "./proposals.ts";
import { addMessage } from "./store.ts";
import { titlesIdle } from "./titles.ts";

/** Втори колега за тестовете: до Треньора, с друг тип запис и други инструкции. */
const FINANCES = `---
name: Финанси
description: Пази сметка на разходите ти.
recordTypes:
  - name: разход
    fields:
      - { name: дата, type: date, required: true }
      - { name: сума, type: number, required: true }
      - { name: бележка, type: text }
---

# Предназначение

- Да знам за какво харча.

# Инструкции

Когато потребителят каже, че е платил нещо, запиши разхода в левове.
`;

/** Откъси от инструкциите на двамата колеги: KOLEGA не бива да ги вижда. */
const COACH_INSTRUCTIONS = "За километрите питай само";
const FINANCES_INSTRUCTIONS = "запиши разхода в левове";

/** Вторник. Седмицата му е от понеделник 30 ноември до неделя 6 декември. */
const TODAY = new Date(2026, 11, 1, 18, 30);

describe("колега в чата", () => {
  let database: Database;
  let coachId: string;

  beforeEach(async () => {
    database = await openDatabase("pglite://memory");
    await migrateDatabase(database);
    coachId = (await ensureSampleModule(database.db, LOCAL_OWNER)).moduleId;
  });

  afterEach(async () => {
    // Заглавията на разговорите се правят на заден план: базата се затваря след тях.
    await titlesIdle();
    await database.close();
  });

  /** Приложението с фалшиви модели: един за KOLEGA и един за колегите. */
  function appWith(answers: { kolega?: FakeReply[]; colleague?: FakeReply[] }) {
    const kolega: FakeCall[] = [];
    const colleague: FakeCall[] = [];
    const models = createModelLayer({
      models: {
        ...DEFAULT_MODELS,
        kolega: { provider: "kolega", model: "kolega" },
        colleague: { provider: "colleague", model: "colleague" },
      },
      providers: {
        kolega: createFakeProvider({ kolega: answers.kolega ?? [] }, { calls: kolega }),
        colleague: createFakeProvider({ colleague: answers.colleague ?? [] }, { calls: colleague }),
      },
    });
    const app = createApp({ db: database.db, models, now: () => TODAY });
    return { app, calls: { kolega, colleague } };
  }

  type App = ReturnType<typeof appWith>["app"];

  async function history(app: App) {
    const response = await app.request("/api/chat");
    expect(response.status).toBe(200);
    return ((await response.json()) as ChatHistoryResponse).messages;
  }

  async function send(app: App, text: string) {
    const response = await app.request("/api/chat/messages", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text }),
    });
    expect(response.status).toBe(200);
    return (await response.text())
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => JSON.parse(line) as ChatStreamEvent);
  }

  /** Последното събитие: записаният отговор. */
  function done(list: ChatStreamEvent[]) {
    const last = list.at(-1);
    if (last?.type !== "done") {
      throw new Error(`Отговорът не завърши с „done“: ${JSON.stringify(list)}`);
    }
    return last.message;
  }

  const handoff = (...colleagues: string[]) => ({
    toolCalls: [{ toolName: HANDOFF_TOOL, input: { colleagues } }],
  });
  const giveBack = { toolCalls: [{ toolName: RETURN_TOOL, input: {} }] };

  /** Прави колегата активен: последният отговор в разговора е негов. */
  async function activate(moduleId: string) {
    await addMessage(database.db, LOCAL_OWNER, "user", "Здравей");
    await addMessage(database.db, LOCAL_OWNER, "assistant", "Здрасти, тук съм.", {
      colleague: { id: moduleId, name: "" },
    });
  }

  async function addFinances() {
    const loaded = await loadModuleSpec(database.db, { ownerId: LOCAL_OWNER, markdown: FINANCES });
    return loaded.moduleId;
  }

  const systemOf = (call: FakeCall | undefined) => String(call?.options.prompt[0]?.content);
  const toolNames = (call: FakeCall | undefined) =>
    (call?.options.tools ?? []).map((tool) => tool.name);

  /** Какво е получил моделът като резултати от tools при дадено извикване. */
  function toolResults(call: FakeCall) {
    return call.options.prompt
      .filter((message) => message.role === "tool")
      .flatMap((message) => message.content)
      .filter((part) => part.type === "tool-result")
      .map((part) => part.output);
  }

  describe("предаване и запис", () => {
    it("„днес бягах 5 км за 30 минути“: отговаря Треньорът и в базата има тренировката", async () => {
      const { app, calls } = appWith({
        kolega: [handoff("Треньор")],
        colleague: [
          {
            toolCalls: [
              {
                toolName: "add_record",
                input: {
                  type: "тренировка",
                  fields: { дата: "2026-12-01", вид: "бягане", километри: 5, минути: 30 },
                },
              },
            ],
          },
          "Записах: 5 км за 30 минути.",
        ],
      });

      const list = await send(app, "днес бягах 5 км за 30 минути");

      expect(done(list)).toMatchObject({
        role: "assistant",
        text: "Записах: 5 км за 30 минути.",
        colleague: { id: coachId, name: "Треньор" },
      });
      // Преди първото парче от отговора браузърът научава кой пише.
      const writer = list.findIndex((event) => event.type === "writer");
      expect(list[writer]).toEqual({ type: "writer", colleague: { id: coachId, name: "Треньор" } });
      expect(writer).toBeLessThan(list.findIndex((event) => event.type === "text-delta"));

      const rows = await database.db.select().from(records);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        ownerId: LOCAL_OWNER,
        moduleId: coachId,
        type: "тренировка",
        fields: { дата: "2026-12-01", вид: "бягане", километри: 5, минути: 30 },
      });
      const changes = await database.db.select().from(recordChanges);
      expect(changes.map((change) => [change.action, change.author])).toEqual([
        ["create", "colleague"],
      ]);
      expect(calls.kolega).toHaveLength(1);
      expect(calls.colleague).toHaveLength(2);
    });

    it("колегата знае коя дата е днес, за да запише „днес“ и да сметне „тази седмица“", async () => {
      const { app, calls } = appWith({ colleague: ["Тук съм."] });
      await activate(coachId);

      await send(app, "Здрасти пак");

      expect(systemOf(calls.colleague[0])).toContain("2026-12-01");
      expect(systemOf(calls.colleague[0])).toContain("вторник");
    });

    it("казаното от KOLEGA преди предаването остава като негово съобщение", async () => {
      const { app } = appWith({
        kolega: [{ text: "Това е за Треньора.", ...handoff("Треньор") }],
        colleague: ["Браво за бягането!"],
      });
      await history(app);

      const list = await send(app, "днес бягах");

      const between = list.find((event) => event.type === "message");
      expect(between).toMatchObject({ message: { text: "Това е за Треньора.", colleague: null } });
      expect(done(list)).toMatchObject({ colleague: { name: "Треньор" } });
      // Всяко от двете съобщения е обявено с автора си, преди да тръгне текстът му.
      expect(list.filter((event) => event.type === "writer")).toEqual([
        { type: "writer", colleague: null },
        { type: "writer", colleague: { id: coachId, name: "Треньор" } },
      ]);
      expect(
        (await history(app)).slice(1).map((message) => [message.colleague?.name, message.text]),
      ).toEqual([
        [undefined, "днес бягах"],
        [undefined, "Това е за Треньора."],
        ["Треньор", "Браво за бягането!"],
      ]);
    });
  });

  describe("грешка по средата на предаване", () => {
    it("нищо от хода не се записва и новият опит минава целия път пак", async () => {
      const said = { text: "Това е за Треньора.", ...handoff("Треньор") };
      const { app, calls } = appWith({
        kolega: [said, said],
        colleague: [{ error: "моделът е претоварен" }, "Браво за бягането!"],
      });
      await history(app);

      const failed = await send(app, "днес бягах");

      expect(failed.at(-1)).toEqual({ type: "error" });
      // Последното в разговора е съобщението на потребителя: то чака нов опит.
      expect((await history(app)).at(-1)).toMatchObject({ role: "user", text: "днес бягах" });

      const retried = await app.request("/api/chat/retry", { method: "POST" });

      expect(retried.status).toBe(200);
      expect(await retried.text()).toContain('"type":"done"');
      expect((await history(app)).slice(2).map((message) => message.text)).toEqual([
        "Това е за Треньора.",
        "Браво за бягането!",
      ]);
      expect(calls.kolega).toHaveLength(2);
    });
  });

  describe("числа от записите", () => {
    it("„колко км избягах тази седмица“ връща сбора от записите, не число от модела", async () => {
      const entry = await openDataEntry(database.db, { ownerId: LOCAL_OWNER, moduleId: coachId });
      const run = (дата: string, километри: number) =>
        entry.add({ type: "тренировка", fields: { дата, вид: "бягане", километри } }, "user");
      await run("2026-11-30", 5);
      await run("2026-12-01", 7.5);
      // Миналата седмица: не влиза в сбора.
      await run("2026-11-27", 10);
      await activate(coachId);

      const { app, calls } = appWith({
        colleague: [
          {
            toolCalls: [
              {
                toolName: "list_records",
                input: {
                  type: "тренировка",
                  dateField: "дата",
                  from: "2026-11-30",
                  to: "2026-12-06",
                  aggregate: "километри",
                },
              },
            ],
          },
          // Фалшивият модел не знае числото: взима го от резултата на tool-а.
          (call) => {
            const output = toolResults({ modelId: "colleague", options: call }).at(-1);
            const sum = output?.type === "json" ? (output.value as { sum: number }).sum : "?";
            return `Тази седмица имаш ${sum} км.`;
          },
        ],
      });

      const list = await send(app, "колко км избягах тази седмица");

      expect(done(list)).toMatchObject({
        text: "Тази седмица имаш 12.5 км.",
        colleague: { name: "Треньор" },
      });
      expect(calls.kolega).toHaveLength(0);
    });
  });

  describe("връщане към KOLEGA", () => {
    it("на въпрос извън сферата на Треньора следващият отговор е от KOLEGA", async () => {
      const { app, calls } = appWith({
        colleague: [giveBack],
        kolega: ["Столицата на Франция е Париж.", "Пак аз."],
      });
      await activate(coachId);

      const list = await send(app, "коя е столицата на Франция?");

      expect(done(list)).toMatchObject({ text: "Столицата на Франция е Париж.", colleague: null });
      expect(list).toContainEqual({ type: "writer", colleague: null });
      // Върналият разговора колега не се предлага пак за същото съобщение.
      expect(toolNames(calls.kolega[0])).toEqual([REMEMBER_TOOL, BUILD_TOOL]);

      // Разговорът остава при KOLEGA и за следващото съобщение.
      expect(done(await send(app, "а на Италия?"))).toMatchObject({ colleague: null });
      expect(calls.colleague).toHaveLength(1);
      expect(calls.kolega).toHaveLength(2);
    });

    it("tool-ът за връщане го има само колегата, не KOLEGA", async () => {
      const { app, calls } = appWith({ colleague: ["Тук съм."], kolega: ["И аз."] });
      await activate(coachId);

      await send(app, "как си?");
      await send(app, "KOLEGA, а ти?");

      expect(toolNames(calls.colleague[0])).toContain(RETURN_TOOL);
      expect(toolNames(calls.kolega[0])).toEqual([
        HANDOFF_TOOL,
        REMEMBER_TOOL,
        BUILD_TOOL,
        ASK_TOOL,
        DESCRIBE_TOOL,
      ]);
    });
  });

  describe("повикване по име", () => {
    it("„Треньор“ праща разговора при Треньора, без да пита KOLEGA", async () => {
      const { app, calls } = appWith({ colleague: ["Тук съм. Какво тренира днес?"] });
      await history(app);

      const list = await send(app, "Треньор");

      expect(done(list)).toMatchObject({ colleague: { id: coachId, name: "Треньор" } });
      expect(calls.kolega).toHaveLength(0);
    });

    it("името може да е с малки букви и да е последвано от въпрос", async () => {
      const { app, calls } = appWith({ colleague: ["Днес е ден за почивка."] });

      const list = await send(app, "треньор, какво да правя днес?");

      expect(done(list)).toMatchObject({ colleague: { name: "Треньор" } });
      expect(calls.kolega).toHaveLength(0);
    });

    it("„KOLEGA“ връща разговора при KOLEGA, без да пита колегата", async () => {
      const { app, calls } = appWith({ kolega: ["Тук съм."] });
      await activate(coachId);

      const list = await send(app, "KOLEGA");

      expect(done(list)).toMatchObject({ text: "Тук съм.", colleague: null });
      expect(calls.colleague).toHaveLength(0);
    });

    it("дума, която само започва с името, не е повикване", async () => {
      const { app, calls } = appWith({ kolega: ["Разбирам те."] });

      const list = await send(app, "Треньорът ми във фитнеса е строг");

      expect(done(list)).toMatchObject({ colleague: null });
      expect(calls.colleague).toHaveLength(0);
    });
  });

  describe("избор между колеги", () => {
    it("с два подходящи колеги KOLEGA пита с бутони, а изборът отива при избрания", async () => {
      const financesId = await addFinances();
      const { app, calls } = appWith({
        kolega: [handoff("Треньор", "Финанси")],
        colleague: ["Записах 60 лв за маратонки."],
      });

      const asked = done(await send(app, "купих маратонки за 60 лв"));

      expect(asked.colleague).toBeNull();
      expect(asked.choices).toEqual(["Треньор", "Финанси"]);
      expect(asked.text.trim()).not.toBe("");
      expect(calls.colleague).toHaveLength(0);
      // Бутоните се виждат и след презареждане.
      expect((await history(app)).at(-1)).toMatchObject({ choices: ["Треньор", "Финанси"] });

      // Бутонът праща името на колегата като съобщение.
      const chosen = done(await send(app, "Финанси"));

      expect(chosen).toMatchObject({ colleague: { id: financesId, name: "Финанси" } });
      expect(chosen.choices).toBeUndefined();
      expect(calls.kolega).toHaveLength(1);
      // Избраният колега вижда и съобщението, заради което е питано.
      expect(JSON.stringify(calls.colleague[0]?.options.prompt)).toContain("купих маратонки");
    });

    it("без подходящ колега отговаря KOLEGA сам", async () => {
      await addFinances();
      const { app, calls } = appWith({ kolega: ["Небето е синьо заради разсейването."] });

      const reply = done(await send(app, "защо небето е синьо?"));

      expect(reply).toMatchObject({ colleague: null });
      expect(reply.choices).toBeUndefined();
      expect(calls.colleague).toHaveLength(0);
    });

    it("tool-ът за предаване приема само имена от каталога", async () => {
      await addFinances();
      const { app, calls } = appWith({
        kolega: [handoff("Готвач"), "Нямаш такъв колега, но мога да помогна аз."],
      });

      const reply = done(await send(app, "какво да сготвя?"));

      expect(reply).toMatchObject({ colleague: null });
      expect(calls.colleague).toHaveLength(0);
      // Отказът се връща на модела като грешка от tool-а.
      expect(toolResults(calls.kolega[1] as FakeCall).map((output) => output.type)).toEqual([
        "error-text",
      ]);
      const sent = calls.kolega[0]?.options.tools?.[0];
      expect(JSON.stringify(sent?.type === "function" && sent.inputSchema)).toContain(
        '"enum":["Треньор","Финанси"]',
      );
    });
  });

  describe("какво вижда моделът", () => {
    it("KOLEGA вижда само каталога: без инструкциите и tools на колегите", async () => {
      await addFinances();
      const { app, calls } = appWith({ kolega: ["Здрасти!"] });

      await send(app, "Здравей");

      const system = systemOf(calls.kolega[0]);
      expect(system).toContain("Треньор: Следи тренировките ти");
      expect(system).toContain("Финанси: Пази сметка на разходите ти.");
      expect(system).not.toContain(COACH_INSTRUCTIONS);
      expect(system).not.toContain(FINANCES_INSTRUCTIONS);
      expect(toolNames(calls.kolega[0])).toEqual([
        HANDOFF_TOOL,
        REMEMBER_TOOL,
        BUILD_TOOL,
        ASK_TOOL,
        DESCRIBE_TOOL,
      ]);
      // И в самия tool няма нищо от типовете записи на колегите.
      const tools = JSON.stringify(calls.kolega[0]?.options.tools);
      expect(tools).not.toContain("тренировка");
      expect(tools).not.toContain("разход");
    });

    it("активният колега има своите инструкции и tools, но не и тези на друг колега", async () => {
      const financesId = await addFinances();
      const { app, calls } = appWith({
        colleague: [
          {
            toolCalls: [
              {
                toolName: "add_record",
                input: { type: "разход", fields: { дата: "2026-12-01", сума: 60 } },
              },
            ],
          },
          "Това не е за мен.",
        ],
      });
      await activate(coachId);

      await send(app, "запиши 60 лв за маратонки");

      const system = systemOf(calls.colleague[0]);
      expect(system).toContain(COACH_INSTRUCTIONS);
      expect(system).not.toContain(FINANCES_INSTRUCTIONS);
      expect(toolNames(calls.colleague[0])).toEqual([
        "add_record",
        "list_records",
        "update_record",
        "delete_record",
        "add_goal",
        "list_goals",
        ASK_TOOL,
        DESCRIBE_TOOL,
        // Предложение до друг колега (#66): само така се стига до чужди данни.
        PROPOSE_TOOL,
        RETURN_TOOL,
        REMEMBER_TOOL,
        // Промяна и отмяна на себе си със строителя (#64).
        CHANGE_TOOL,
        REVERT_TOOL,
      ]);
      const tools = JSON.stringify(calls.colleague[0]?.options.tools);
      expect(tools).toContain("тренировка");
      expect(tools).not.toContain("разход");
      expect(tools).not.toContain(HANDOFF_TOOL);
      // Опитът да пише в типа на другия колега се отказва и в неговия модул няма нищо.
      expect(toolResults(calls.colleague[1] as FakeCall).at(-1)?.type).toBe("error-text");
      const rows = await database.db.select().from(records);
      expect(rows.filter((row) => row.moduleId === financesId)).toEqual([]);
      expect(rows).toEqual([]);
    });
  });

  describe("след презареждане", () => {
    it("се вижда кой е отговорил на всяко съобщение и разговорът продължава с колегата", async () => {
      const { app, calls } = appWith({
        kolega: ["Здрасти! Аз съм KOLEGA.", handoff("Треньор")],
        colleague: ["Браво! Колко километра?", "Записах 5 км."],
      });
      await history(app);
      await send(app, "здравей");
      await send(app, "днес бягах");

      // Презареждането е ново четене на разговора от базата.
      const messages = await history(app);

      expect(messages.map((message) => [message.role, message.colleague?.name ?? null])).toEqual([
        ["assistant", null],
        ["user", null],
        ["assistant", null],
        ["user", null],
        ["assistant", "Треньор"],
      ]);
      expect(messages.at(-1)?.colleague).toEqual({ id: coachId, name: "Треньор" });

      // Следващото съобщение отива направо при Треньора, без KOLEGA.
      expect(done(await send(app, "5"))).toMatchObject({ colleague: { name: "Треньор" } });
      expect(calls.kolega).toHaveLength(2);
      expect(calls.colleague).toHaveLength(2);
      // Треньорът вижда разговора дотук, включително своя предишен отговор.
      expect(JSON.stringify(calls.colleague[1]?.options.prompt)).toContain(
        "Браво! Колко километра?",
      );
    });

    it("чужд колега не се вижда и не става активен", async () => {
      const foreign = await loadModuleSpec(database.db, { ownerId: "друг", markdown: FINANCES });
      const { app, calls } = appWith({ kolega: ["Тук съм."] });
      await activate(foreign.moduleId);

      expect((await history(app)).at(-1)?.colleague).toBeNull();
      expect(done(await send(app, "Финанси"))).toMatchObject({ colleague: null });
      expect(calls.colleague).toHaveLength(0);
      expect(systemOf(calls.kolega[0])).not.toContain("Финанси: Пази сметка");
    });
  });
});
