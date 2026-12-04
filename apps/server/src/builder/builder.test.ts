import type { ChatHistoryResponse, ChatMessage, ChatStreamEvent } from "@kolega/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../app.ts";
import { RETURN_TOOL } from "../chat/colleagues.ts";
import { titlesIdle } from "../chat/titles.ts";
import { type Database, migrateDatabase, openDatabase } from "../db/client.ts";
import { LOCAL_OWNER } from "../db/owner.ts";
import { builds, records } from "../db/schema.ts";
import { t } from "../i18n/bg.ts";
import { addFact } from "../memory/store.ts";
import { DEFAULT_MODELS } from "../models/config.ts";
import { createFakeProvider, type FakeCall, type FakeReply } from "../models/fake.ts";
import { createModelLayer } from "../models/layer.ts";
import { ensureSampleModule, listCatalogue } from "../modules/store.ts";
import { BUILD_TOOL, FINISH_TOOL, RESUME_TOOL, UPDATE_TOOL } from "./names.ts";

const TODAY = new Date(2026, 11, 1, 18, 30);

/** Съобщение отпреди строенето: строителят го получава с целия разговор. */
const OLD_CHAT = "Здрасти, как си днес?";
/** Факт от кратката памет за потребителя: строителят трябва да го получи. */
const FACT = "Получава заплата в левове.";
const REQUEST = "Колега, който пази сметка на разходите на потребителя.";
const QUESTION_1 = "В левове ли харчиш и искаш ли бележка към всеки разход?";
const QUESTION_2 = "Искаш ли панелът да показва сбора за месеца?";

/** Пълна и валидна спецификация на „Финанси“ за update_spec. */
const FINANCES = {
  name: "Финанси",
  description: "Пази сметка на разходите ти.",
  recordTypes: [
    {
      name: "разход",
      fields: [
        { name: "дата", type: "date", required: true },
        { name: "сума", type: "number", required: true },
        { name: "бележка", type: "text" },
      ],
    },
  ],
  purposes: ["Да знам за какво харча."],
  instructions: "Когато потребителят каже, че е платил нещо, запиши разхода в левове.",
  panel: "Сборът на разходите за месеца и последните разходи.",
};
const ALL_PARTS = ["name", "description", "purposes", "recordTypes", "instructions", "panel"];

const call = (toolName: string, input: unknown = {}) => ({ toolCalls: [{ toolName, input }] });
const startBuild = call(BUILD_TOOL, { request: REQUEST, name: "Финанси" });
const finish = call(FINISH_TOOL);
/** Кодът на панела от пишещия кода. */
const PANEL_CODE = "```tsx\nexport default function Panel() {\n  return <p>Финанси</p>;\n}\n```";

describe("строителят", () => {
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

  function appWith(answers: {
    kolega?: FakeReply[];
    colleague?: FakeReply[];
    builder?: FakeReply[];
    codegen?: FakeReply[];
  }) {
    const calls = {
      kolega: [] as FakeCall[],
      colleague: [] as FakeCall[],
      builder: [] as FakeCall[],
      codegen: [] as FakeCall[],
    };
    // Панелът се строи веднага след резюмето, затова пишещият кода винаги има отговор.
    const replies = { codegen: Array<FakeReply>(4).fill(PANEL_CODE), ...answers };
    const provider = (role: keyof typeof calls) =>
      createFakeProvider({ [role]: replies[role] ?? [] }, { calls: calls[role] });
    const models = createModelLayer({
      models: {
        ...DEFAULT_MODELS,
        kolega: { provider: "kolega", model: "kolega" },
        colleague: { provider: "colleague", model: "colleague" },
        builder: { provider: "builder", model: "builder" },
        codegen: { provider: "codegen", model: "codegen" },
      },
      providers: {
        kolega: provider("kolega"),
        colleague: provider("colleague"),
        builder: provider("builder"),
        codegen: provider("codegen"),
      },
    });
    const app = createApp({
      db: database.db,
      models,
      now: () => TODAY,
      buildPanel: async () => ({ ok: true, html: "<!doctype html>" }),
    });
    return { app, calls };
  }

  type App = ReturnType<typeof appWith>["app"];

  /** Бутоните под резюмето с прегледа. */
  const READY = [t.builder.accept, t.builder.fix, t.builder.change.cancel];

  async function history(app: App): Promise<ChatMessage[]> {
    const response = await app.request("/api/chat");
    return ((await response.json()) as ChatHistoryResponse).messages;
  }

  /** Праща съобщение и връща записания отговор. */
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

  /** Всичко, което моделът е получил при едно извикване, като текст. */
  const seen = (entry: FakeCall | undefined) => JSON.stringify(entry?.options.prompt ?? null);
  const system = (entry: FakeCall | undefined) => String(entry?.options.prompt[0]?.content);
  const author = (message: ChatMessage) => message.colleague?.name ?? "KOLEGA";

  /** Стига до въпроса колко подробно да пита строителят. */
  async function startBuilding(app: App) {
    await history(app);
    await send(app, OLD_CHAT);
    await send(app, "искам колега за разходите ми");
    return send(app, "да");
  }

  const kolegaUntilBuild: FakeReply[] = [
    "Добре съм, благодаря!",
    "Да ти направя ли колега „Финанси“, който пази сметка на разходите ти?",
    startBuild,
  ];

  it("от заявка с „кратко“ и 2 рунда въпроси до колега в каталога, който записва разходи", async () => {
    const { app, calls } = appWith({
      kolega: [...kolegaUntilBuild, call("handoff_to_colleague", { colleagues: ["Финанси"] })],
      builder: [
        QUESTION_1,
        { ...call(UPDATE_TOOL, { name: "Финанси" }), text: "" },
        QUESTION_2,
        call(UPDATE_TOOL, { ...FINANCES, proposed: ["instructions"] }),
        finish,
      ],
      colleague: [
        call("add_record", {
          type: "разход",
          fields: { дата: "2026-12-01", сума: 12, бележка: "обяд" },
        }),
        "Записах 12 лв за обяд.",
      ],
      codegen: ["```tsx\nexport default function Panel() {\n  return <p>Финанси</p>;\n}\n```"],
    });

    await addFact(database.db, { ownerId: LOCAL_OWNER, moduleId: null }, FACT);
    const question = await startBuilding(app);
    expect(author(question)).toBe(t.builder.name);
    expect(question.text).toContain("около 2 минути");
    expect(question.choices).toEqual(["Подробно", "Средно", "Кратко", "Ти реши"]);

    expect((await send(app, "Кратко")).text).toBe(QUESTION_1);
    expect(system(calls.builder[0])).toContain("още най-много 2 рунда");
    expect((await send(app, "В левове, с бележка")).text).toBe(QUESTION_2);
    expect(system(calls.builder[2])).toContain("още най-много 1 рунда");

    const summary = await send(app, "Да");
    expect(system(calls.builder[3])).toContain("Не задавай повече въпроси");
    expect(author(summary)).toBe(t.builder.name);
    expect(summary.text).toContain("Ето го колегата „Финанси“");
    expect(summary.text).toContain("• разход: дата, сума, бележка");
    // Панелът е построен веднага: прегледът е в същото съобщение като резюмето.
    expect(summary.text.endsWith(t.builder.panelReady)).toBe(true);
    expect(summary.panelPreview).toBeDefined();
    expect(summary.choices).toEqual(READY);
    expect(await listCatalogue(database.db, LOCAL_OWNER)).toEqual([]);

    const done = await send(app, t.builder.accept);
    expect(author(done)).toBe("KOLEGA");
    expect(done.text).toBe(t.builder.done("Финанси", "Пази сметка на разходите ти."));
    expect((await listCatalogue(database.db, LOCAL_OWNER)).map((entry) => entry.name)).toEqual([
      "Финанси",
    ]);

    const reply = await send(app, "похарчих 12 лв за обяд");
    expect(author(reply)).toBe("Финанси");
    const saved = await database.db.select({ fields: records.fields }).from(records);
    expect(saved.map((row) => row.fields)).toEqual([
      { дата: "2026-12-01", сума: 12, бележка: "обяд" },
    ]);

    // Контекстът на строителя: инструкциите му, кратката памет, черновата и целият разговор.
    expect(system(calls.builder[0])).toContain(FACT);
    for (const entry of calls.builder) {
      expect(seen(entry)).toContain(OLD_CHAT);
      expect(seen(entry)).toContain("[KOLEGA] Добре съм, благодаря!");
      expect(seen(entry)).toContain("[Потребител] искам колега за разходите ми");
      expect(seen(entry)).toContain(REQUEST);
    }
    expect(system(calls.builder[3])).toContain('"name": "Финанси"');

    // Контекстът на KOLEGA след строенето: старият чат и само резюмето от строенето.
    const after = seen(calls.kolega.at(-1));
    expect(after).toContain(OLD_CHAT);
    expect(after).toContain(done.text);
    for (const fromBuild of [
      QUESTION_1,
      QUESTION_2,
      "В левове, с бележка",
      "Кратко",
      summary.text,
    ]) {
      expect(after).not.toContain(JSON.stringify(fromBuild).slice(1, -1));
    }
    expect(after).not.toContain(t.builder.panelReady);
  });

  it("с „ти реши“ строителят не пита, а в резюмето всичко решено от него е отбелязано", async () => {
    const { app, calls } = appWith({
      kolega: kolegaUntilBuild,
      builder: [call(UPDATE_TOOL, { ...FINANCES, proposed: ALL_PARTS }), finish],
    });
    await startBuilding(app);

    const summary = await send(app, "Ти реши");

    expect(system(calls.builder[0])).toContain("Не задавай повече въпроси");
    expect(summary.choices).toEqual(READY);
    const parts = summary.text
      .split("\n")
      .filter((line) => /^(Ето|Защо|Цели|Какво|Панел)/.test(line));
    expect(parts).toHaveLength(5);
    for (const line of parts) {
      expect(line).toContain(t.builder.proposedMark);
    }
    const [build] = await database.db.select().from(builds);
    expect(build?.detail).toBe("auto");
  });

  it("частите, казани от потребителя, не са отбелязани като предложени", async () => {
    const { app } = appWith({
      kolega: kolegaUntilBuild,
      builder: [call(UPDATE_TOOL, { ...FINANCES, proposed: ["panel"] }), finish],
    });
    await startBuilding(app);

    const summary = await send(app, "Кратко");

    const marked = summary.text.split("\n").filter((line) => line.includes(t.builder.proposedMark));
    expect(marked).toEqual([`Панел: ${FINANCES.panel} ${t.builder.proposedMark}`]);
  });

  it("„Поправи“ връща в разговора и нищо не е включено", async () => {
    const { app, calls } = appWith({
      kolega: kolegaUntilBuild,
      builder: [
        call(UPDATE_TOOL, { ...FINANCES, proposed: ALL_PARTS }),
        finish,
        call(UPDATE_TOOL, { panel: "Само последните разходи." }),
        finish,
      ],
    });
    await startBuilding(app);
    await send(app, "Ти реши");

    const back = await send(app, "Поправи");
    expect(author(back)).toBe(t.builder.name);
    expect(back.text).toBe(t.builder.whatToFix);
    expect(await listCatalogue(database.db, LOCAL_OWNER)).toEqual([]);

    const again = await send(app, "панелът да показва само последните разходи");
    expect(seen(calls.builder.at(-2))).toContain("панелът да показва само последните разходи");
    expect(again.text).toContain("Панел: Само последните разходи.");
    // Новият преглед тръгва от показания панел и от желанието на потребителя.
    expect(again.panelPreview).toBeDefined();
    expect(seen(calls.codegen[1])).toContain("панелът да показва само последните разходи");
    expect(seen(calls.codegen[1])).toContain("<p>Финанси</p>");
    expect(again.text).not.toContain(`Панел: Само последните разходи. ${t.builder.proposedMark}`);
    expect(await listCatalogue(database.db, LOCAL_OWNER)).toEqual([]);
  });

  it("друг въпрос връща към KOLEGA, черновата остава, а после строенето продължава от същия въпрос", async () => {
    const { app, calls } = appWith({
      kolega: [...kolegaUntilBuild, "2 + 2 е 4.", call(RESUME_TOOL)],
      builder: [
        { ...call(UPDATE_TOOL, { name: "Финанси" }) },
        QUESTION_1,
        call(RETURN_TOOL),
        "Ясно, в левове.",
      ],
    });
    await startBuilding(app);
    expect((await send(app, "Средно")).text).toBe(QUESTION_1);

    const answer = await send(app, "Колко е 2 + 2?");
    expect(author(answer)).toBe("KOLEGA");
    expect(answer.text).toBe("2 + 2 е 4.");
    const [draft] = await database.db.select().from(builds);
    expect(draft?.state).toBe("paused");
    expect(draft?.spec).toEqual({ name: "Финанси" });
    // KOLEGA вижда въпроса, но не и разговора със строителя.
    expect(seen(calls.kolega.at(-1))).toContain("Колко е 2 + 2?");
    expect(seen(calls.kolega.at(-1))).not.toContain(QUESTION_1);

    const resumed = await send(app, "Хайде да довършим колегата за разходите");
    expect(system(calls.kolega.at(-1))).toContain(REQUEST);
    expect(calls.kolega.at(-1)?.options.tools?.map((tool) => tool.name)).toContain(RESUME_TOOL);
    expect(author(resumed)).toBe(t.builder.name);
    expect(resumed.text).toBe(QUESTION_1);

    expect((await send(app, "В левове")).text).toBe("Ясно, в левове.");
    expect(seen(calls.builder.at(-1))).toContain("В левове");
    // Строителят вижда и казаното на KOLEGA, докато строенето е било чернова.
    expect(seen(calls.builder.at(-1))).toContain("Колко е 2 + 2?");
  });

  describe("невалидна спецификация", () => {
    const broken = {
      ...FINANCES,
      recordTypes: [{ name: "разход", fields: [{ name: "сума", type: "пари" }] }],
    };

    it("строителят получава грешката и опитва пак", async () => {
      const { app, calls } = appWith({
        kolega: kolegaUntilBuild,
        builder: [call(UPDATE_TOOL, broken), finish, call(UPDATE_TOOL, FINANCES), finish],
      });
      await startBuilding(app);

      const summary = await send(app, "Ти реши");

      expect(seen(calls.builder[2])).toContain("recordTypes[0].fields[0].type");
      expect(summary.choices).toEqual(READY);
    });

    it("след 3 неуспеха потребителят вижда разбираемо съобщение и черновата остава", async () => {
      const { app } = appWith({
        kolega: kolegaUntilBuild,
        builder: [call(UPDATE_TOOL, broken), finish, finish, finish],
      });
      await startBuilding(app);

      const reply = await send(app, "Ти реши");

      expect(author(reply)).toBe(t.builder.name);
      expect(reply.text).toBe(t.builder.gaveUp);
      const [draft] = await database.db.select().from(builds);
      expect(draft?.state).toBe("open");
      expect(draft?.spec).toEqual(broken);
      expect(await listCatalogue(database.db, LOCAL_OWNER)).toEqual([]);
    });
  });

  it("ако сферата вече има колега, KOLEGA предлага промяна, а не втори колега", async () => {
    await ensureSampleModule(database.db, LOCAL_OWNER);
    const { app, calls } = appWith({
      kolega: [
        "Вече имаш Треньор. Да го разширим ли вместо нов колега?",
        call(BUILD_TOOL, { request: "Колега за тренировките.", name: "треньор" }),
        "Треньор вече следи тренировките ти, по-добре да го разширим.",
      ],
    });
    await history(app);

    await send(app, "искам колега за тренировките ми");
    expect(system(calls.kolega[0])).toContain("предложи вместо това да го промениш");

    const reply = await send(app, "да");
    expect(seen(calls.kolega[2])).toContain(t.builder.exists("Треньор"));
    expect(author(reply)).toBe("KOLEGA");
    expect(await database.db.select().from(builds)).toEqual([]);
  });

  it("KOLEGA не строи без изрично „да“", async () => {
    const { app, calls } = appWith({
      kolega: [startBuild, "Да ти направя ли колега за разходите?"],
    });
    await history(app);

    const reply = await send(app, "искам колега за разходите ми");

    expect(seen(calls.kolega[1])).toContain(t.builder.notAgreed);
    expect(reply.text).toBe("Да ти направя ли колега за разходите?");
    expect(await database.db.select().from(builds)).toEqual([]);
  });
});
