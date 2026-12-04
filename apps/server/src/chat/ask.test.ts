import type { ChatHistoryResponse, ChatStreamEvent } from "@kolega/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../app.ts";
import { CHANGE_TOOL, REVERT_TOOL } from "../builder/change.ts";
import { BUILD_TOOL } from "../builder/names.ts";
import { openDataEntry } from "../data/entry.ts";
import { type Database, migrateDatabase, openDatabase } from "../db/client.ts";
import { LOCAL_OWNER } from "../db/owner.ts";
import { records } from "../db/schema.ts";
import { REMEMBER_TOOL } from "../memory/agent-memory.ts";
import { DEFAULT_MODELS } from "../models/config.ts";
import { createFakeProvider, type FakeCall, type FakeReply } from "../models/fake.ts";
import { createModelLayer } from "../models/layer.ts";
import { ensureSampleModule, loadModuleSpec } from "../modules/store.ts";
import { ASK_TOOL, DESCRIBE_TOOL, MAX_ASKS } from "./ask.ts";
import { HANDOFF_TOOL, RETURN_TOOL } from "./colleagues.ts";
import { PROPOSE_TOOL } from "./proposals.ts";
import { addMessage } from "./store.ts";
import { titlesIdle } from "./titles.ts";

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

Пази срещите подредени по дата и час. Тайна-инструкция-на-организатора.
`;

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

const ORGANIZER_INSTRUCTIONS = "Тайна-инструкция-на-организатора";
const FINANCES_INSTRUCTIONS = "запиши разхода в левове";
/** Бележка в запис на Финанси: не бива да стига до никой друг. */
const SECRET_NOTE = "подарък-за-рождения-ден";

/** Вторник. Седмицата му е от понеделник 30 ноември до неделя 6 декември. */
const TODAY = new Date(2026, 11, 1, 18, 30);

describe("въпрос към колега", () => {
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

  function done(list: ChatStreamEvent[]) {
    const last = list.at(-1);
    if (last?.type !== "done") {
      throw new Error(`Отговорът не завърши с „done“: ${JSON.stringify(list)}`);
    }
    return last.message;
  }

  async function activate(moduleId: string) {
    await addMessage(database.db, LOCAL_OWNER, "user", "Здравей");
    await addMessage(database.db, LOCAL_OWNER, "assistant", "Здрасти, тук съм.", {
      colleague: { id: moduleId, name: "" },
    });
  }

  async function add(markdown: string) {
    return (await loadModuleSpec(database.db, { ownerId: LOCAL_OWNER, markdown })).moduleId;
  }

  async function addOrganizer() {
    const id = await add(ORGANIZER);
    const entry = await openDataEntry(database.db, { ownerId: LOCAL_OWNER, moduleId: id });
    const event = (дата: string, час: string, заглавие: string) =>
      entry.add({ type: "събитие", fields: { дата, час, заглавие } }, "user");
    await event("2026-12-02", "09:00", "работа");
    await event("2026-12-04", "14:00", "зъболекар");
    return id;
  }

  async function addFinances() {
    const id = await add(FINANCES);
    const entry = await openDataEntry(database.db, { ownerId: LOCAL_OWNER, moduleId: id });
    await entry.add(
      { type: "разход", fields: { дата: "2026-12-01", сума: 120, бележка: SECRET_NOTE } },
      "user",
    );
    return id;
  }

  const ask = (colleague: string, question: string) => ({
    toolCalls: [{ toolName: ASK_TOOL, input: { colleague, question } }],
  });
  const systemOf = (call: FakeCall | undefined) => String(call?.options.prompt[0]?.content);
  const toolNames = (call: FakeCall | undefined) =>
    (call?.options.tools ?? []).map((tool) => tool.name);
  /** Резултатите от tools, които моделът е получил при това извикване. */
  function toolResults(call: FakeCall | undefined) {
    return (call?.options.prompt ?? [])
      .filter((message) => message.role === "tool")
      .flatMap((message) => message.content)
      .filter((part) => part.type === "tool-result")
      .map((part) => part.output);
  }

  it("Треньорът пита Организатора за свободното време и отговаря с неговите данни", async () => {
    const organizerId = await addOrganizer();
    await activate(coachId);
    const { app, calls } = appWith({
      colleague: [
        ask("Организатор", "Кога е свободен потребителят тази седмица?"),
        // Организаторът чете своите записи в отделен разговор.
        {
          toolCalls: [
            {
              toolName: "list_records",
              input: { type: "събитие", dateField: "дата", from: "2026-11-30", to: "2026-12-06" },
            },
          ],
        },
        (call) =>
          JSON.stringify(toolResults({ modelId: "", options: call })).includes("зъболекар")
            ? "Свободен е в сряда и в петък след 18:00."
            : "Не намерих срещи.",
        "Свободен си в сряда и в петък след 18:00. Да сложим тренировка в сряда вечер?",
      ],
    });

    const list = await send(app, "кога имам свободно време да тренирам тази седмица");

    const reply = done(list);
    expect(reply).toMatchObject({
      colleague: { id: coachId, name: "Треньор" },
      text: "Свободен си в сряда и в петък след 18:00. Да сложим тренировка в сряда вечер?",
      asks: [{ from: "Треньор", to: "Организатор" }],
    });
    // Редът „Треньор попита Организатор“ тръгва към браузъра веднага, преди отговора.
    expect(list).toContainEqual({ type: "asked", ask: { from: "Треньор", to: "Организатор" } });
    // Организаторът е отговорил от своя модул и е видял само въпроса, не разговора.
    const organizer = calls.colleague[1];
    expect(systemOf(organizer)).toContain(ORGANIZER_INSTRUCTIONS);
    expect(systemOf(organizer)).toContain("Треньор те пита");
    expect(organizer?.options.prompt.slice(1)).toEqual([
      {
        role: "user",
        content: [{ type: "text", text: "Кога е свободен потребителят тази седмица?" }],
      },
    ]);
    expect(toolNames(organizer)).toEqual(
      expect.arrayContaining(["list_records", "list_goals", ASK_TOOL]),
    );
    expect(toolNames(organizer)).not.toContain("add_record");
    expect(toolNames(organizer)).not.toContain(RETURN_TOOL);
    expect(organizerId).toBeTruthy();
    // След презареждане редът се вижда пак.
    expect((await history(app)).at(-1)?.asks).toEqual([{ from: "Треньор", to: "Организатор" }]);
  });

  it("в контекста на питащия влиза само краткият отговор, не записите и инструкциите", async () => {
    await addFinances();
    await activate(coachId);
    const { app, calls } = appWith({
      colleague: [
        ask("Финанси", "Колко е похарчил потребителят за спорт?"),
        { toolCalls: [{ toolName: "list_records", input: { type: "разход" } }] },
        "Похарчил е 120 лв.",
        "Похарчил си 120 лв. за спорт.",
      ],
    });

    await send(app, "колко ми струва спортът");

    // Финанси са видели своя запис...
    expect(JSON.stringify(calls.colleague[2]?.options.prompt)).toContain(SECRET_NOTE);
    // ...а Треньорът получава само отговора.
    const coach = calls.colleague[3];
    expect(toolResults(coach)).toEqual([{ type: "json", value: { answer: "Похарчил е 120 лв." } }]);
    const seen = JSON.stringify(coach?.options);
    expect(seen).not.toContain(SECRET_NOTE);
    expect(seen).not.toContain(FINANCES_INSTRUCTIONS);
    expect(seen).not.toContain("сума");
  });

  it(`${MAX_ASKS + 1}-ият пореден въпрос към същия колега се спира и разговорът завършва с отговор`, async () => {
    await addOrganizer();
    await activate(coachId);
    const question = ask("Организатор", "Кога съм свободен?");
    const { app, calls } = appWith({
      colleague: [
        ...Array.from({ length: MAX_ASKS }, () => [question, "Сряда."]).flat(),
        question,
        // Следващият не стига до Организатора: Треньорът отговаря с каквото има.
        "Свободен си в сряда.",
      ],
    });

    const list = await send(app, "кога да тренирам");

    expect(done(list)).toMatchObject({ text: "Свободен си в сряда." });
    expect(list.some((event) => event.type === "error")).toBe(false);
    expect(list.filter((event) => event.type === "asked")).toHaveLength(MAX_ASKS);
    expect(calls.colleague).toHaveLength(2 * MAX_ASKS + 2);
    const last = toolResults(calls.colleague.at(-1)).at(-1);
    expect(last).toMatchObject({ type: "json", value: { stopped: true } });
  });

  it("новото съобщение на потребителя нулира брояча на въпросите", async () => {
    await addOrganizer();
    await activate(coachId);
    const question = ask("Организатор", "Кога съм свободен?");
    const { app, calls } = appWith({
      colleague: [
        ...Array.from({ length: MAX_ASKS }, () => [question, "Сряда."]).flat(),
        "Свободен си в сряда.",
        // Второто съобщение: същият колега пак може да бъде питан.
        question,
        "Сряда.",
        "Пак в сряда.",
      ],
    });

    await send(app, "кога да тренирам");
    const second = await send(app, "а сега?");

    expect(done(second)).toMatchObject({ text: "Пак в сряда." });
    expect(second.filter((event) => event.type === "asked")).toHaveLength(1);
    const last = toolResults(calls.colleague.at(-1)).at(-1);
    expect(last).toMatchObject({ type: "json", value: { answer: "Сряда." } });
  });

  it("питаният може да пита друг колега и по веригата се вижда всеки въпрос", async () => {
    await addOrganizer();
    await addFinances();
    await activate(coachId);
    const { app, calls } = appWith({
      colleague: [
        ask("Организатор", "Има ли нещо платено тази седмица?"),
        ask("Финанси", "Какво е платено тази седмица?"),
        "120 лв. във вторник.",
        "Във вторник е платено 120 лв.",
        "Във вторник си платил 120 лв.",
      ],
    });

    const list = await send(app, "имам ли нещо платено тази седмица");

    expect(done(list).asks).toEqual([
      { from: "Треньор", to: "Организатор" },
      { from: "Организатор", to: "Финанси" },
    ]);
    // Организаторът вижда само отговора на Финанси.
    expect(JSON.stringify(calls.colleague[3]?.options)).not.toContain(SECRET_NOTE);
  });

  it("„как върви седмицата ми“: KOLEGA пита двата колеги и дава един общ отговор", async () => {
    await addFinances();
    const { app, calls } = appWith({
      kolega: [
        {
          toolCalls: [
            {
              toolName: ASK_TOOL,
              input: { colleague: "Треньор", question: "Как върви седмицата с тренировките?" },
            },
            {
              toolName: ASK_TOOL,
              input: { colleague: "Финанси", question: "Колко е похарчено тази седмица?" },
            },
          ],
        },
        "Седмицата върви добре: имаш две тренировки и си похарчил 120 лв.",
      ],
      colleague: ["Две тренировки досега.", "120 лв. досега."],
    });
    await history(app);

    const list = await send(app, "как върви седмицата ми");

    const reply = done(list);
    expect(reply).toMatchObject({
      colleague: null,
      text: "Седмицата върви добре: имаш две тренировки и си похарчил 120 лв.",
      asks: [
        { from: "KOLEGA", to: "Треньор" },
        { from: "KOLEGA", to: "Финанси" },
      ],
    });
    // Един общ отговор: нито предаване, нито избор с бутони.
    expect(list.filter((event) => event.type === "message")).toEqual([]);
    expect(reply.choices).toBeUndefined();
    expect((await history(app)).slice(-2).map((message) => message.role)).toEqual([
      "user",
      "assistant",
    ]);
    // Разговорът не се предава: всеки колега вижда само въпроса на KOLEGA.
    for (const call of calls.colleague) {
      expect(call.options.prompt).toHaveLength(2);
      expect(JSON.stringify(call.options.prompt)).not.toContain("как върви седмицата ми");
    }
    expect(toolNames(calls.kolega[0])).toEqual([
      HANDOFF_TOOL,
      REMEMBER_TOOL,
      BUILD_TOOL,
      ASK_TOOL,
      DESCRIBE_TOOL,
    ]);
    expect(systemOf(calls.kolega[0])).toContain(ASK_TOOL);
  });

  describe("до чужди записи се стига само с въпрос", () => {
    it("колегата няма tool за записите на друг и описанието е без записи и инструкции", async () => {
      const financesId = await addFinances();
      await activate(coachId);
      const { app, calls } = appWith({
        colleague: [
          // Опит да прочете типа на Финанси със своя tool.
          { toolCalls: [{ toolName: "list_records", input: { type: "разход" } }] },
          { toolCalls: [{ toolName: DESCRIBE_TOOL, input: { colleague: "Финанси" } }] },
          "Ще попитам Финанси.",
        ],
      });

      await send(app, "покажи разходите ми");

      const coach = calls.colleague[0];
      expect(toolNames(coach)).toEqual([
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
      // Знае името и описанието на другия колега, но не инструкциите и типовете му.
      expect(systemOf(coach)).toContain("Финанси: Пази сметка на разходите ти.");
      expect(systemOf(coach)).not.toContain(FINANCES_INSTRUCTIONS);
      expect(systemOf(coach)).not.toContain("разход:");
      // Собственият list_records не приема чужд тип.
      expect(toolResults(calls.colleague[1]).at(-1)?.type).toBe("error-text");
      // Описанието дава предназначението и типовете, но не записите и инструкциите.
      const described = toolResults(calls.colleague[2]).at(-1);
      expect(described).toMatchObject({
        type: "json",
        value: { name: "Финанси", purposes: ["Да знам за какво харча."] },
      });
      expect(JSON.stringify(described)).toContain("разход");
      const seen = JSON.stringify(calls.colleague.map((call) => call.options));
      expect(seen).not.toContain(SECRET_NOTE);
      expect(seen).not.toContain(FINANCES_INSTRUCTIONS);
      // Записът на Финанси си е там, непокътнат.
      const rows = await database.db.select().from(records);
      expect(rows.filter((row) => row.moduleId === financesId)).toHaveLength(1);
    });

    it("колега не може да пита себе си, нито несъществуващ колега", async () => {
      await addFinances();
      await activate(coachId);
      const { app, calls } = appWith({
        colleague: [
          ask("Треньор", "Колко тренирах?"),
          ask("Счетоводител", "Колко дължа?"),
          "Добре.",
        ],
      });

      const list = await send(app, "здрасти");

      expect(list.some((event) => event.type === "asked")).toBe(false);
      expect(toolResults(calls.colleague[2]).map((output) => output.type)).toEqual([
        "error-text",
        "error-text",
      ]);
    });
  });
});
