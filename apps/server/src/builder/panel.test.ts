import type {
  ChatHistoryResponse,
  ChatMessage,
  ChatStreamEvent,
  ModuleDetails,
  PanelListResult,
  PanelToolResponse,
} from "@kolega/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../app.ts";
import { titlesIdle } from "../chat/titles.ts";
import { type Database, migrateDatabase, openDatabase } from "../db/client.ts";
import { LOCAL_OWNER } from "../db/owner.ts";
import { builds, moduleVersions, type SpecDraft } from "../db/schema.ts";
import { t } from "../i18n/bg.ts";
import { addFact } from "../memory/store.ts";
import { DEFAULT_MODELS } from "../models/config.ts";
import { createFakeProvider, type FakeCall, type FakeReply } from "../models/fake.ts";
import { createModelLayer } from "../models/layer.ts";
import { renderModuleSpec } from "../modules/spec.ts";
import { listCatalogue } from "../modules/store.ts";
import { buildPanel, type PanelBuilder } from "../panel/build.ts";
import { panelCatalog } from "../panel/catalog.ts";
import { BUILD_TOOL, FINISH_TOOL, PANEL_TOOL, RESUME_TOOL, UPDATE_TOOL } from "./names.ts";
import { MAX_PANEL_ATTEMPTS } from "./panel.ts";

/**
 * Строителят пише кода на панела (#63): резюмето идва заедно с преглед с примерни
 * данни, а след „Да“ колегата е включен с този панел.
 */

const TODAY = new Date(2026, 11, 1, 18, 30);
const OLD_CHAT = "Здрасти, как си днес?";
const FACT = "Получава заплата в левове.";
const REQUEST = "Колега, който пази сметка на разходите на потребителя.";

const FINANCES = {
  name: "Финанси",
  description: "Пази сметка на разходите ти.",
  recordTypes: [
    {
      name: "разход",
      fields: [
        { name: "дата", type: "date", required: true },
        { name: "сума", type: "number", required: true },
        { name: "категория", type: "choice", required: true, options: ["храна", "сметки"] },
      ],
    },
  ],
  purposes: ["Да знам за какво харча."],
  instructions: "Когато потребителят каже, че е платил нещо, запиши разхода.",
  panel: "Сборът на разходите и последните разходи.",
};

/** Работещ панел по спецификацията на „Финанси“. */
const GOOD = `import { NumberCard, useRecords } from "@kolega/panel";

export default function Panel() {
  const spent = useRecords({ type: "разход", aggregate: "сума" });
  return (
    <main className="panel">
      <NumberCard label="Общо" value={spent.data?.sum ?? 0} unit="лв" />
    </main>
  );
}
`;
/** Същият панел с грешка в типовете: етикетът е число. */
const BROKEN = GOOD.replace('label="Общо"', "label={42}");
const SECOND = GOOD.replace('label="Общо"', 'label="Похарчено"');

const fenced = (code: string) => `Ето кода:\n\n\`\`\`tsx\n${code}\`\`\`\n`;
const call = (toolName: string, input: unknown = {}) => ({ toolCalls: [{ toolName, input }] });

/** Бърза сборка за тестовете: кодът с „label={42}“ не минава, всичко друго минава. */
const fakeBuild: PanelBuilder = async (source) =>
  source.includes("label={42}")
    ? { ok: false, error: "panel.tsx(7,19): error TS2322: Type 'number' is not assignable." }
    : { ok: true, html: `<!doctype html><title>${source.length}</title>` };

describe("строителят пише кода на панела", () => {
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

  function appWith(
    codegen: FakeReply[],
    build: PanelBuilder = fakeBuild,
    kolegaAfter: FakeReply[] = [],
    builderAfter: FakeReply[] = [],
  ) {
    const calls = {
      kolega: [] as FakeCall[],
      builder: [] as FakeCall[],
      codegen: [] as FakeCall[],
    };
    const answers: Record<keyof typeof calls, FakeReply[]> = {
      kolega: [
        "Добре съм, благодаря!",
        "Да ти направя ли колега „Финанси“?",
        call(BUILD_TOOL, { request: REQUEST, name: "Финанси" }),
        ...kolegaAfter,
      ],
      builder: [call(UPDATE_TOOL, FINANCES), call(FINISH_TOOL), ...builderAfter],
      codegen,
    };
    const provider = (role: keyof typeof calls) =>
      createFakeProvider({ [role]: answers[role] }, { calls: calls[role] });
    const models = createModelLayer({
      models: {
        ...DEFAULT_MODELS,
        kolega: { provider: "kolega", model: "kolega" },
        builder: { provider: "builder", model: "builder" },
        codegen: { provider: "codegen", model: "codegen" },
      },
      providers: {
        kolega: provider("kolega"),
        builder: provider("builder"),
        codegen: provider("codegen"),
      },
    });
    const app = createApp({ db: database.db, models, buildPanel: build, now: () => TODAY });
    return { app, calls };
  }

  type App = ReturnType<typeof appWith>["app"];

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
    return { message: last.message, events };
  }

  const READY = [t.builder.accept, t.builder.fix, t.builder.change.cancel];

  /** Стига до резюмето: панелът се строи веднага и прегледът идва в същото съобщение. */
  async function untilPreview(
    app: App,
  ): Promise<{ message: ChatMessage; events: ChatStreamEvent[] }> {
    await addFact(database.db, { ownerId: LOCAL_OWNER, moduleId: null }, FACT);
    await app.request("/api/chat");
    await send(app, OLD_CHAT);
    await send(app, "искам колега за разходите ми");
    await send(app, "да");
    return send(app, "Ти реши");
  }

  const seen = (entry: FakeCall | undefined) => JSON.stringify(entry?.options.prompt ?? null);

  async function previewTool(app: App, buildId: number, name: string, args: unknown) {
    const response = await app.request(`/api/builds/${buildId}/panel/tools`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, arguments: args }),
    });
    return (await response.json()) as PanelToolResponse;
  }

  it("продължена чернова с показан панел: съобщението пак носи прегледа", async () => {
    const { app } = appWith([fenced(GOOD)], fakeBuild, [call(RESUME_TOOL)]);
    const { message: preview } = await untilPreview(app);
    expect(preview.panelPreview).toBeDefined();
    // „Нов разговор“ оставя строенето като чернова.
    await database.db.update(builds).set({ state: "paused" });

    const { message: resumed } = await send(app, "Хайде да довършим колегата за разходите");
    expect(resumed.text).toBe(preview.text);
    expect(resumed.choices).toEqual(READY);
    expect(resumed.buildId).toBe(preview.buildId);
    expect(resumed.panelPreview).toBe(preview.panelPreview);
  });

  it("резюмето идва с прегледа: „строя панела“, преглед с примерни данни и след едно „Да“ колегата е в каталога с панела", async () => {
    const { app } = appWith([fenced(GOOD)]);

    const { message: preview, events } = await untilPreview(app);
    const building = events.findIndex(
      (event) => event.type === "text-delta" && event.text === t.builder.buildingPanel,
    );
    expect(building).toBeGreaterThan(0);
    expect(events[building - 1]).toEqual({
      type: "writer",
      colleague: { id: "builder", name: t.builder.name },
    });
    expect(preview.colleague?.name).toBe(t.builder.name);
    // Едно съобщение: резюмето с думи, после прегледът с бутоните.
    expect(preview.text).toContain("Ето го колегата „Финанси“");
    expect(preview.text.endsWith(t.builder.panelReady)).toBe(true);
    expect(preview.choices).toEqual(READY);
    expect(preview.panelPreview).toMatch(/^[0-9a-f]{64}$/);
    // Прегледът е и в записания разговор, не само в потока.
    const saved = (await (await app.request("/api/chat")).json()) as ChatHistoryResponse;
    expect(saved.messages.at(-1)?.panelPreview).toBe(preview.panelPreview);
    // Нищо не е включено, докато потребителят гледа прегледа.
    expect(await listCatalogue(database.db, LOCAL_OWNER)).toEqual([]);

    const buildId = preview.buildId as number;
    const html = await app.request(`/api/builds/${buildId}/panel`);
    expect(html.status).toBe(200);
    expect(await html.text()).toBe(`<!doctype html><title>${GOOD.length}</title>`);
    expect(html.headers.get("content-security-policy")).toMatch(/^sandbox allow-scripts;/);

    // Примерните данни минават през същия вход за данните, по типа запис от спецификацията.
    const listed = await previewTool(app, buildId, "records_list", {
      type: "разход",
      aggregate: "сума",
    });
    if (!listed.ok) {
      throw new Error(listed.error.message);
    }
    const result = listed.result as PanelListResult;
    expect(result.count).toBeGreaterThan(0);
    expect(result.sum).toBeGreaterThan(0);
    expect(result.records[0]?.fields).toMatchObject({ категория: expect.any(String) });

    const { message: done } = await send(app, t.builder.accept);
    expect(done.colleague ?? null).toBeNull();
    expect(done.text).toBe(t.builder.done("Финанси", FINANCES.description));
    const [entry] = await listCatalogue(database.db, LOCAL_OWNER);
    expect(entry?.name).toBe("Финанси");
    // Спецификацията и кодът са една версия на колегата.
    const versions = await database.db.select().from(moduleVersions);
    expect(versions).toHaveLength(1);
    const [build] = await database.db.select().from(builds);
    expect(versions[0]?.specMarkdown).toBe(renderModuleSpec(build?.spec ?? {}));
    expect(versions[0]?.panelSource).toBe(GOOD);
    const details = (await (
      await app.request(`/api/modules/${entry?.moduleId}`)
    ).json()) as ModuleDetails;
    expect(details.panel.status).toBe("ready");
    // Прегледът и панелът на включения колега идват в една и съща изолирана среда.
    const panel = await app.request(`/api/modules/${entry?.moduleId}/panel`);
    const again = await app.request(`/api/builds/${buildId}/panel`);
    for (const header of ["content-security-policy", "x-content-type-options", "cache-control"]) {
      expect(again.headers.get(header)).toBe(panel.headers.get(header));
    }
    // Примерните данни не са стигнали до истинските записи.
    const real = await app.request(`/api/modules/${entry?.moduleId}/panel/tools`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "records_list", arguments: { type: "разход" } }),
    });
    expect(((await real.json()) as { result: PanelListResult }).result.count).toBe(0);
  });

  it("строителят отговаря с думи, докато прегледът чака: бутоните остават и „Да“ включва колегата", async () => {
    const { app } = appWith([fenced(GOOD)], fakeBuild, [], ["Числото е сборът на всички разходи."]);
    await untilPreview(app);

    const { message: answer } = await send(app, "какво показва числото?");
    expect(answer.text).toBe("Числото е сборът на всички разходи.");
    expect(answer.choices).toEqual(READY);

    const { message: done } = await send(app, t.builder.accept);
    expect(done.text).toBe(t.builder.done("Финанси", FINANCES.description));
    expect(await listCatalogue(database.db, LOCAL_OWNER)).toHaveLength(1);
  });

  it("„Откажи“ при прегледа на нов колега: строенето спира и нищо не е включено", async () => {
    const { app } = appWith([fenced(GOOD)]);
    await untilPreview(app);

    const { message } = await send(app, t.builder.change.cancel);

    expect(message.text).toBe(t.builder.cancelled);
    expect(message.colleague ?? null).toBeNull();
    expect(await listCatalogue(database.db, LOCAL_OWNER)).toEqual([]);
    const [build] = await database.db.select().from(builds);
    expect(build?.state).toBe("cancelled");
  });

  it("„Поправи“ с думи води до нов преглед, а нищо не е включено дотогава", async () => {
    const wish = "числото да се казва „Похарчено“";
    const { app, calls } = appWith(
      [fenced(GOOD), fenced(SECOND)],
      fakeBuild,
      [],
      [call(PANEL_TOOL, { wish })],
    );
    const first = (await untilPreview(app)).message;

    const back = (await send(app, t.builder.fix)).message;
    expect(back.text).toBe(t.builder.whatToFix);
    expect(await listCatalogue(database.db, LOCAL_OWNER)).toEqual([]);

    const again = (await send(app, wish)).message;
    expect(again.text).toBe(t.builder.panelReady);
    expect(again.choices).toEqual(READY);
    expect(again.panelPreview).toBeDefined();
    expect(again.panelPreview).not.toBe(first.panelPreview);
    // Пишещият кода получава предишния код и желанието на потребителя.
    expect(seen(calls.codegen[1])).toContain(JSON.stringify(wish).slice(1, -1));
    expect(seen(calls.codegen[1])).toContain('label=\\"Общо\\"');
    const [build] = await database.db.select().from(builds);
    expect(build?.panelSource).toBe(SECOND);
    expect(await listCatalogue(database.db, LOCAL_OWNER)).toEqual([]);
  });

  it("код с грешка в типовете не стига до потребителя: грешката се връща на модела и вторият опит минава", async () => {
    const { app, calls } = appWith([fenced(BROKEN), fenced(GOOD)], buildPanel);
    const { message, events } = await untilPreview(app);

    expect(calls.codegen).toHaveLength(2);
    // Истинската проверка на типовете: грешката от tsc стига до модела във втория опит.
    expect(seen(calls.codegen[1])).toContain("TS2322");
    expect(seen(calls.codegen[1])).toContain("label={42}");
    expect(message.text.endsWith(t.builder.panelReady)).toBe(true);
    expect(message.panelPreview).toBeDefined();
    // Потребителят не вижда нищо от първия опит.
    expect(JSON.stringify(events)).not.toContain("TS2322");
    const [build] = await database.db.select().from(builds);
    expect(build?.panelSource).toBe(GOOD);
    expect(build?.panelHtml).toMatch(/^<!doctype html>/);
  }, 60_000);

  it("след 3 неуспешни опита: разбираемо съобщение, колегата се включва без панел, а черновата остава", async () => {
    const { app, calls } = appWith(Array(MAX_PANEL_ATTEMPTS).fill(fenced(BROKEN)));
    const { message, events } = await untilPreview(app);

    expect(calls.codegen).toHaveLength(3);
    // Резюмето остава и без панел: потребителят знае какво включва.
    expect(message.text).toContain("Ето го колегата „Финанси“");
    expect(message.text.endsWith(t.builder.panelGaveUp)).toBe(true);
    expect(message.choices).toEqual([
      t.builder.withoutPanel,
      t.builder.fix,
      t.builder.change.cancel,
    ]);
    expect(message.panelPreview).toBeUndefined();
    expect(JSON.stringify(events)).not.toContain("TS2322");
    expect((await app.request(`/api/builds/${message.buildId}/panel`)).status).toBe(404);
    expect(await listCatalogue(database.db, LOCAL_OWNER)).toEqual([]);

    const done = (await send(app, t.builder.withoutPanel)).message;
    expect(done.text).toBe(t.builder.done("Финанси", FINANCES.description));
    const [entry] = await listCatalogue(database.db, LOCAL_OWNER);
    const details = (await (
      await app.request(`/api/modules/${entry?.moduleId}`)
    ).json()) as ModuleDetails;
    expect(details.panel).toEqual({ status: "none" });
    const [build] = await database.db.select().from(builds);
    expect(build?.state).toBe("done");
    expect(build?.panelSource).toBe(BROKEN);
  });

  it("в контекста за генериране има само спецификацията и описанието на каталога", async () => {
    const { app, calls } = appWith([fenced(GOOD)]);
    await untilPreview(app);

    const prompt = calls.codegen[0]?.options.prompt;
    expect(prompt).toEqual([
      { role: "system", content: t.builder.codegen.instructions },
      {
        role: "user",
        content: [
          {
            type: "text",
            text: t.builder.codegen.request(
              renderModuleSpec(FINANCES as SpecDraft),
              await panelCatalog(),
            ),
          },
        ],
      },
    ]);
    // Нищо от чата, паметта, заявката от KOLEGA или разговора със строителя.
    for (const outside of [OLD_CHAT, FACT, REQUEST, "искам колега", "Ти реши", t.builder.name]) {
      expect(seen(calls.codegen[0])).not.toContain(outside);
    }
    expect(calls.codegen[0]?.options.tools ?? []).toEqual([]);
  });
});
