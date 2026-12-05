import type {
  ChatMessage,
  ChatStreamEvent,
  ModuleVersionsResponse,
  PanelToolResponse,
} from "@kolega/shared";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../app.ts";
import { openDataEntry } from "../data/entry.ts";
import { type Database, migrateDatabase, openDatabase } from "../db/client.ts";
import { LOCAL_OWNER } from "../db/owner.ts";
import { builds, moduleVersions, records } from "../db/schema.ts";
import { t } from "../i18n/bg.ts";
import { DEFAULT_MODELS } from "../models/config.ts";
import { createFakeProvider, type FakeCall, type FakeReply } from "../models/fake.ts";
import { createModelLayer } from "../models/layer.ts";
import { parseModuleSpec } from "../modules/spec.ts";
import { currentSpec, loadModuleSpec, sampleSpecMarkdown } from "../modules/store.ts";
import { addVersion } from "../modules/versions.ts";
import type { PanelBuilder } from "../panel/build.ts";
import { openBuild } from "./builder.ts";
import { CHANGE_TOOL, dropRemovedFields, REVERT_TOOL } from "./change.ts";

vi.mock("./change.ts", async (original) => {
  const actual = await original<typeof import("./change.ts")>();
  return { ...actual, dropRemovedFields: vi.fn(actual.dropRemovedFields) };
});

import { titlesIdle } from "../chat/titles.ts";
import { FINISH_TOOL, PANEL_TOOL, UPDATE_TOOL } from "./names.ts";

/**
 * Промяна и отмяна на готов колега (#64): през строителя с разликата, нова версия
 * със спецификация и панел, отмяна с думи или от настройките.
 */

const TODAY = new Date(2026, 11, 1, 18, 30);

/** Треньорът с поле за пулса. */
const TRAINER = sampleSpecMarkdown().replace(
  "      - { name: минути, type: number }",
  "      - { name: минути, type: number }\n      - { name: пулс, type: number }",
);
const TRAINER_PANEL = `import { List } from "@kolega/panel";\n\nexport default function Panel() {\n  return <List type="тренировка" />;\n}\n`;
const WATER_PANEL = `${TRAINER_PANEL}// вода\n`;
const NO_PULSE_PANEL = `${TRAINER_PANEL}// без пулс\n`;

const trainingType = (pulse: boolean, required = false) => ({
  name: "тренировка",
  fields: [
    { name: "дата", type: "date", required: true },
    { name: "вид", type: "text", required: true },
    { name: "километри", type: "number" },
    { name: "минути", type: "number" },
    ...(pulse ? [{ name: "пулс", type: "number", required }] : []),
  ],
});
const WATER_TYPE = {
  name: "вода",
  fields: [
    { name: "дата", type: "date", required: true },
    { name: "литри", type: "number", required: true },
  ],
};

const call = (toolName: string, input: unknown = {}) => ({ toolCalls: [{ toolName, input }] });
const fenced = (code: string) => `\`\`\`tsx\n${code}\`\`\``;
const ADD_WATER = call(CHANGE_TOOL, {
  request: "Добави проследяване на водата.",
  summary: "Добавя проследяване на водата",
});
const QUESTION = "Колко вода искаш да пиеш на ден?";

describe("промяна и отмяна на готов колега", () => {
  let database: Database;
  let moduleId: string;

  beforeEach(async () => {
    database = await openDatabase("pglite://memory");
    await migrateDatabase(database);
    moduleId = (
      await loadModuleSpec(database.db, {
        ownerId: LOCAL_OWNER,
        markdown: TRAINER,
        panelSource: TRAINER_PANEL,
      })
    ).moduleId;
  });

  afterEach(async () => {
    // Заглавията на разговорите се правят на заден план: базата се затваря след тях.
    await titlesIdle();
    await database.close();
  });

  const scope = () => ({ ownerId: LOCAL_OWNER, moduleId });

  async function addTrainings(count: number, pulse: boolean) {
    const entry = await openDataEntry(database.db, scope());
    for (let index = 0; index < count; index += 1) {
      const fields = { дата: "2026-11-20", вид: "бягане", ...(pulse ? { пулс: 140 + index } : {}) };
      await entry.add({ type: "тренировка", fields }, "user");
    }
  }

  function appWith(answers: {
    colleague?: FakeReply[];
    builder?: FakeReply[];
    codegen?: FakeReply[];
  }) {
    const calls = {
      colleague: [] as FakeCall[],
      builder: [] as FakeCall[],
      codegen: [] as FakeCall[],
    };
    const provider = (role: keyof typeof calls) =>
      createFakeProvider({ [role]: answers[role] ?? [] }, { calls: calls[role] });
    const models = createModelLayer({
      models: {
        ...DEFAULT_MODELS,
        colleague: { provider: "colleague", model: "colleague" },
        builder: { provider: "builder", model: "builder" },
        codegen: { provider: "codegen", model: "codegen" },
      },
      providers: {
        colleague: provider("colleague"),
        builder: provider("builder"),
        codegen: provider("codegen"),
      },
    });
    const buildPanel: PanelBuilder = async (source) => ({
      ok: true,
      html: `<!doctype html><title>${source.length}</title>`,
    });
    const app = createApp({ db: database.db, models, now: () => TODAY, buildPanel });
    return { app, calls };
  }

  type App = ReturnType<typeof appWith>["app"];

  async function send(app: App, text: string, chat = "/api/chat"): Promise<ChatMessage> {
    const response = await app.request(`${chat}/messages`, {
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

  async function versions(app: App) {
    const response = await app.request(`/api/modules/${moduleId}/versions`);
    return ((await response.json()) as ModuleVersionsResponse).versions;
  }

  async function panelTool(app: App, name: string, args: unknown) {
    const response = await app.request(`/api/modules/${moduleId}/panel/tools`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, arguments: args }),
    });
    return (await response.json()) as PanelToolResponse;
  }

  async function count(app: App, type: string) {
    const reply = await panelTool(app, "records_list", { type });
    return "result" in reply ? (reply.result as { count: number }).count : -1;
  }

  /** Текущата версия на колегата и кодът на панела ѝ. */
  async function panelSourceNow() {
    const current = await currentSpec(database.db, scope());
    const all = await database.db
      .select()
      .from(moduleVersions)
      .where(eq(moduleVersions.moduleId, moduleId));
    const source = all.find((row) => row.version === current?.version)?.panelSource;
    return { current, source };
  }

  /** „Треньор, добави проследяване на водата“ до новата версия с вода. */
  async function addWater(app: App) {
    await app.request("/api/chat");
    const question = await send(app, "Треньор, добави проследяване на водата");
    expect(question.colleague?.name).toBe(t.builder.name);
    expect(question.text).toBe(QUESTION);
    // Панелът се строи веднага: разликата и прегледът са едно съобщение.
    const diff = await send(app, "2 литра");
    // Докато се гледат разликата и прегледът, колегата е още на старата версия.
    expect((await versions(app)).map((version) => version.version)).toEqual([1]);
    const done = await send(app, t.builder.accept);
    return { question, diff, done };
  }

  const waterAnswers = () => ({
    colleague: [ADD_WATER],
    builder: [
      QUESTION,
      call(UPDATE_TOOL, { recordTypes: [trainingType(true), WATER_TYPE] }),
      call(FINISH_TOOL),
    ],
    codegen: [fenced(WATER_PANEL)],
  });

  it("„добави проследяване на водата“: разликата с прегледа на новия панел, едно „Да“, вода се записва, старите тренировки са на място", async () => {
    await addTrainings(3, false);
    const { app, calls } = appWith(waterAnswers());
    const { diff, done } = await addWater(app);

    // Строителят е получил промяната и текущата спецификация, а не нов колега.
    expect(JSON.stringify(calls.builder[0]?.options.prompt)).toContain(
      t.builder.change.requestMessage("Треньор", "Добави проследяване на водата."),
    );
    // Само разликата: новият тип, без старото, което не се сменя.
    expect(diff.text).toContain("Ето какво се сменя при „Треньор“");
    expect(diff.text).toContain(t.builder.change.newType("вода", ["дата", "литри"]));
    expect(diff.text).not.toContain("километри");
    expect(diff.text).not.toContain("Махам");
    expect(diff.choices).toEqual([t.builder.accept, t.builder.fix, t.builder.change.cancel]);

    // Новият панел тръгва от кода на текущия със заявката.
    expect(JSON.stringify(calls.codegen[0]?.options.prompt)).toContain("<List type=");
    expect(diff.text.endsWith(t.builder.change.panelReady)).toBe(true);
    expect(diff.panelPreview).toMatch(/^[0-9a-f]{64}$/);

    expect(done.text).toBe(t.builder.change.done("Треньор"));
    expect(done.colleague?.id).toBe(moduleId);
    const now = await panelSourceNow();
    expect(now.current?.version).toBe(2);
    expect(now.current?.spec.recordTypes.map((type) => type.name)).toEqual(["тренировка", "вода"]);
    expect(now.current?.spec.links).toEqual(parseModuleSpec(TRAINER).links);
    expect(now.source).toBe(WATER_PANEL);

    const added = await panelTool(app, "records_add", {
      type: "вода",
      fields: { дата: "2026-12-01", литри: 2 },
    });
    expect(added).toHaveProperty("result");
    expect(await count(app, "вода")).toBe(1);
    expect(await count(app, "тренировка")).toBe(3);
  });

  it("чернова за промяна остарява, щом колегата получи нова версия: изхвърля се и не връща старото", async () => {
    const { app } = appWith(waterAnswers());
    await app.request("/api/chat");
    await send(app, "Треньор, добави проследяване на водата");
    const draft = await openBuild(database.db, LOCAL_OWNER);
    expect(draft?.baseVersion).toBe(1);

    // Докато черновата чака, колегата е променен по друг път.
    await addVersion(database.db, scope(), {
      markdown: TRAINER,
      panelSource: NO_PULSE_PANEL,
      parent: 1,
      summary: "Друга промяна",
    });

    expect(await openBuild(database.db, LOCAL_OWNER)).toBeUndefined();
    const [row] = await database.db.select().from(builds);
    expect(row?.state).toBe("cancelled");
  });

  it("желание за панела при прегледа: разликата казва какъв е новият панел, а панелът се пренаписва веднага, без ново резюме", async () => {
    const WISH = "Числата да са кратко, например 2 × 5, без думи.";
    const { app, calls } = appWith({
      colleague: [ADD_WATER],
      builder: [
        QUESTION,
        call(UPDATE_TOOL, {
          recordTypes: [trainingType(true), WATER_TYPE],
          panel: "Водата за деня и последните тренировки.",
        }),
        call(FINISH_TOOL),
        call(PANEL_TOOL, { wish: WISH, panel: "Водата за деня с кратки числа." }),
      ],
      codegen: [fenced(WATER_PANEL), fenced(`${WATER_PANEL}// кратко\n`)],
    });
    await app.request("/api/chat");
    await send(app, "Треньор, добави проследяване на водата");
    const preview = await send(app, "2 литра");
    expect(preview.text).toContain("Сменям панела.");
    expect(preview.text).toContain("Новият панел: Водата за деня и последните тренировки.");

    // Потребителят пише направо, без да натиска „Поправи“.
    const fixed = await send(app, WISH);

    expect(calls.builder.at(-1)?.options.tools?.map((tool) => tool.name)).toContain(PANEL_TOOL);
    expect(fixed.text).toBe(t.builder.change.panelReady);
    expect(fixed.choices).toEqual([t.builder.accept, t.builder.fix, t.builder.change.cancel]);
    expect(fixed.panelPreview).toMatch(/^[0-9a-f]{64}$/);
    expect(fixed.panelPreview).not.toBe(preview.panelPreview);
    // Пишещият кода получава показания панел и желанието.
    const asked = JSON.stringify(calls.codegen[1]?.options.prompt);
    expect(asked).toContain("// вода");
    expect(asked).toContain(WISH);
    const [build] = await database.db.select().from(builds);
    expect(build?.spec.panel).toBe("Водата за деня с кратки числа.");
    expect(build?.panelSource).toContain("// кратко");
  });

  it("„махни пулса“ при 42 записа с пулс: „42 записа ще загубят“ и полето изчезва чак след потвърждение, а стойностите са в историята", async () => {
    await addTrainings(42, true);
    const { app } = appWith({
      colleague: [call(CHANGE_TOOL, { request: "Махни пулса.", summary: "Маха пулса" })],
      builder: [
        "Да махна ли пулса от всички тренировки?",
        call(UPDATE_TOOL, { recordTypes: [trainingType(false)] }),
        call(FINISH_TOOL),
      ],
      codegen: [fenced(NO_PULSE_PANEL)],
    });
    await app.request("/api/chat");
    await send(app, "Треньор, махни пулса");
    const diff = await send(app, "да");
    expect(diff.text).toContain("42 записа ще загубят „пулс“");
    expect(diff.text).toContain("остават в историята");
    expect(diff.text).toContain(t.builder.change.removedField("тренировка", "пулс", 42));

    // Преди потвърждението нищо не е сменено.
    const before = await database.db.select({ fields: records.fields }).from(records);
    expect(before.filter((row) => "пулс" in row.fields)).toHaveLength(42);
    expect((await currentSpec(database.db, scope()))?.version).toBe(1);

    await send(app, t.builder.accept);

    const current = await currentSpec(database.db, scope());
    expect(current?.version).toBe(2);
    expect(current?.spec.recordTypes[0]?.fields.map((field) => field.name)).not.toContain("пулс");
    const after = await database.db
      .select({ id: records.id, fields: records.fields })
      .from(records);
    expect(after.filter((row) => "пулс" in row.fields)).toHaveLength(0);
    const entry = await openDataEntry(database.db, scope());
    const history = await entry.history(after[0]?.id as string);
    expect(history.at(-1)?.before?.fields).toHaveProperty("пулс");
    expect(history.at(-1)?.after?.fields).not.toHaveProperty("пулс");
  });

  it("провал при махането на полетата връща и новата версия: няма версия 2, а записите още имат полето (#167)", async () => {
    await addTrainings(3, true);
    const { app } = appWith({
      colleague: [call(CHANGE_TOOL, { request: "Махни пулса.", summary: "Маха пулса" })],
      builder: [
        "Да махна ли пулса от всички тренировки?",
        call(UPDATE_TOOL, { recordTypes: [trainingType(false)] }),
        call(FINISH_TOOL),
      ],
      codegen: [fenced(NO_PULSE_PANEL)],
    });
    await app.request("/api/chat");
    await send(app, "Треньор, махни пулса");
    await send(app, "да");

    // Махането минава докрай и чак тогава се проваля.
    const real = vi.mocked(dropRemovedFields).getMockImplementation();
    vi.mocked(dropRemovedFields).mockImplementationOnce(async (...args) => {
      await real?.(...args);
      throw new Error("провал по средата");
    });
    const response = await app.request("/api/chat/messages", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: t.builder.accept }),
    });
    await response.text();

    expect((await currentSpec(database.db, scope()))?.version).toBe(1);
    expect(await database.db.select().from(moduleVersions)).toHaveLength(1);
    const rows = await database.db.select({ fields: records.fields }).from(records);
    expect(rows.filter((row) => "пулс" in row.fields)).toHaveLength(3);
  });

  it("ново задължително поле не може да се добави към тип запис със стари записи", async () => {
    await addTrainings(2, false);
    const problem = t.builder.change.requiredOnOld("тренировка", "сърце");
    const required = {
      ...trainingType(false),
      fields: [...trainingType(false).fields, { name: "сърце", type: "number", required: true }],
    };
    const { app, calls } = appWith({
      colleague: [call(CHANGE_TOOL, { request: "Добави сърце.", summary: "Добавя сърце" })],
      builder: [
        "Задължително ли да е?",
        call(UPDATE_TOOL, { recordTypes: [required] }),
        call(FINISH_TOOL),
        "Не мога да го направя задължително: има стари тренировки.",
      ],
    });
    await app.request("/api/chat");
    await send(app, "Треньор, добави сърдечен ритъм");
    const reply = await send(app, "да, задължително");

    expect(JSON.stringify(calls.builder.at(-1)?.options.prompt)).toContain(problem);
    expect(reply.choices).toBeUndefined();
    expect((await versions(app)).map((version) => version.version)).toEqual([1]);
  });

  it("„върни както беше“ пита и връща и спецификацията, и панела; записите за вода се скриват и се появяват пак с новата версия", async () => {
    await addTrainings(3, false);
    const answers = waterAnswers();
    const { app } = appWith({
      ...answers,
      colleague: [ADD_WATER, call(REVERT_TOOL)],
    });
    await addWater(app);
    await panelTool(app, "records_add", {
      type: "вода",
      fields: { дата: "2026-12-01", литри: 2 },
    });
    // Тренировка, записана с новата версия: и тя е от отменената версия.
    await panelTool(app, "records_add", {
      type: "тренировка",
      fields: { дата: "2026-12-01", вид: "плуване" },
    });
    expect(await count(app, "тренировка")).toBe(4);

    const question = await send(app, "Треньор, върни както беше");
    expect(question.text).toContain("Да върна ли „Треньор“ както беше");
    expect(question.choices).toEqual([t.builder.change.revertYes, t.builder.change.revertNo]);
    // Нищо не е върнато преди потвърждението.
    expect((await panelSourceNow()).current?.version).toBe(2);

    const reverted = await send(app, t.builder.change.revertYes);
    expect(reverted.text).toBe(t.builder.change.reverted("Треньор"));
    const now = await panelSourceNow();
    expect(now.current?.version).toBe(1);
    expect(now.current?.spec.recordTypes.map((type) => type.name)).toEqual(["тренировка"]);
    expect(now.source).toBe(TRAINER_PANEL);
    expect(await count(app, "тренировка")).toBe(3);
    // Скрити, не изтрити.
    const rows = await database.db.select().from(records);
    expect(rows).toHaveLength(5);
    expect(rows.every((row) => row.deletedAt === null)).toBe(true);

    // Връщам новата версия от настройките: записите се появяват пак.
    const restored = await app.request(`/api/modules/${moduleId}/versions/2/restore`, {
      method: "POST",
    });
    expect(restored.status).toBe(204);
    expect(await count(app, "вода")).toBe(1);
    expect(await count(app, "тренировка")).toBe(4);
  });

  it("„Не“ на въпроса за връщане не сменя нищо, а първата версия няма към какво да се върне", async () => {
    const { app } = appWith({
      ...waterAnswers(),
      colleague: [call(REVERT_TOOL), ADD_WATER, call(REVERT_TOOL)],
    });
    await app.request("/api/chat");
    const first = await send(app, "Треньор, върни както беше");
    expect(first.text).toBe(t.builder.change.noPrevious);

    const question = await send(app, "Треньор, добави проследяване на водата");
    expect(question.text).toBe(QUESTION);
    await send(app, "2 литра");
    await send(app, t.builder.accept);
    await send(app, "Треньор, върни както беше");
    const kept = await send(app, t.builder.change.revertNo);
    expect(kept.text).toBe(t.builder.change.revertKept);
    expect((await currentSpec(database.db, scope()))?.version).toBe(2);
  });

  it("в настройките има списък с версиите с дата и кратко описание и версия се връща оттам", async () => {
    const { app } = appWith(waterAnswers());
    await addWater(app);

    const list = await versions(app);
    expect(list).toEqual([
      {
        version: 2,
        summary: "Добавя проследяване на водата",
        createdAt: expect.any(String),
        current: true,
      },
      { version: 1, summary: null, createdAt: expect.any(String), current: false },
    ]);
    expect(Number.isNaN(Date.parse(list[0]?.createdAt as string))).toBe(false);

    const restored = await app.request(`/api/modules/${moduleId}/versions/1/restore`, {
      method: "POST",
    });
    expect(restored.status).toBe(204);
    expect((await versions(app)).find((version) => version.current)?.version).toBe(1);
    expect((await currentSpec(database.db, scope()))?.spec.recordTypes).toHaveLength(1);

    const missing = await app.request(`/api/modules/${moduleId}/versions/9/restore`, {
      method: "POST",
    });
    expect(missing.status).toBe(404);
  });

  it("отказана промяна при прегледа не оставя нова версия", async () => {
    const { app } = appWith(waterAnswers());
    await app.request("/api/chat");
    await send(app, "Треньор, добави проследяване на водата");
    const preview = await send(app, "2 литра");
    expect(preview.panelPreview).toBeDefined();
    expect(preview.choices).toEqual([t.builder.accept, t.builder.fix, t.builder.change.cancel]);

    const cancelled = await send(app, t.builder.change.cancel);

    expect(cancelled.text).toBe(t.builder.change.cancelled);
    expect(cancelled.colleague?.id).toBe(moduleId);
    expect((await versions(app)).map((version) => version.version)).toEqual([1]);
    const states = await database.db.select({ state: builds.state }).from(builds);
    expect(states.map((row) => row.state)).toEqual(["cancelled"]);
  });

  it("промяна, поискана в чата на колегата, минава през строителя и остава в този чат (#212)", async () => {
    const { app, calls } = appWith(waterAnswers());
    const chat = `/api/chat/kolegi/${moduleId}`;

    const question = await send(app, "Добави проследяване на водата", chat);
    expect(question.colleague?.name).toBe(t.builder.name);
    expect(question.text).toBe(QUESTION);
    expect(JSON.stringify(calls.builder[0]?.options.prompt)).toContain(
      t.builder.change.requestMessage("Треньор", "Добави проследяване на водата."),
    );
    // Строенето е на чата на колегата: главният чат не го вижда и не го продължава.
    expect((await openBuild(database.db, LOCAL_OWNER, moduleId))?.moduleId).toBe(moduleId);
    expect(await openBuild(database.db, LOCAL_OWNER)).toBeUndefined();

    await send(app, "2 литра", chat);
    const done = await send(app, t.builder.accept, chat);
    expect(done.text).toContain("Треньор");
    expect((await versions(app)).map((version) => version.version)).toEqual([2, 1]);

    // Целият разговор е под колегата, а при KOLEGA няма нищо.
    const listed = await app.request("/api/chat/razgovori");
    const { conversations } = (await listed.json()) as { conversations: { chat: string | null }[] };
    expect(conversations.map((item) => item.chat)).toEqual([moduleId]);
    const history = (await (await app.request(chat)).json()) as { messages: ChatMessage[] };
    expect(history.messages.map((message) => message.text)).toContain("2 литра");
  });

  it("строене за колегата, започнато в главния чат, не влиза в неговия чат (#212)", async () => {
    await database.db.insert(builds).values({
      ownerId: LOCAL_OWNER,
      request: "Добави вода.",
      state: "open",
      spec: {},
      moduleId,
      baseVersion: 1,
    });
    expect((await openBuild(database.db, LOCAL_OWNER))?.moduleId).toBe(moduleId);
    expect(await openBuild(database.db, LOCAL_OWNER, moduleId)).toBeUndefined();
  });
});
