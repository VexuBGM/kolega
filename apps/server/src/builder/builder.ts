import type { ChatColleague, ChatMessage, ChatStreamEvent, ModelRole } from "@kolega/shared";
import type { ModelMessage } from "ai";
import { and, desc, eq, isNull, notInArray } from "drizzle-orm";
import { z } from "zod";
import { type AgentTool, type AgentUsage, runAgent } from "../chat/agent.ts";
import { RETURN_TOOL, returnTool } from "../chat/colleagues.ts";
import { loadVoice } from "../chat/kolega.ts";
import type { ReplyDetails } from "../chat/store.ts";
import type { Db } from "../db/client.ts";
import { builds, chatMessages, documents, modules, type SpecDraft } from "../db/schema.ts";
import { documentContext, withDocuments } from "../documents/context.ts";
import type { Embedder } from "../documents/embeddings.ts";
import { documentTools } from "../documents/search.ts";
import { t } from "../i18n/bg.ts";
import { listFacts } from "../memory/store.ts";
import type { ModelLayer } from "../models/layer.ts";
import { type ModuleSpec, parseModuleSpec, renderModuleSpec, SpecError } from "../modules/spec.ts";
import { type CatalogueEntry, currentSpec, loadModuleSpec } from "../modules/store.ts";
import { addVersion, findVersion, parentOf, switchVersion } from "../modules/versions.ts";
import { type PanelBuilder, panelBuildKey } from "../panel/build.ts";
import { panelCatalog } from "../panel/catalog.ts";
import {
  CHANGE_TOOL,
  changeProblem,
  diffText,
  draftOf,
  dropRemovedFields,
  REVERT_TOOL,
} from "./change.ts";
import { conversationText } from "./conversation.ts";
import { BUILD_TOOL, BUILDER, FINISH_TOOL, PANEL_TOOL, RESUME_TOOL, UPDATE_TOOL } from "./names.ts";
import { generatePanel } from "./panel.ts";

export type Build = typeof builds.$inferSelect;
type Detail = NonNullable<Build["detail"]>;

/** Всичко, което строителят получава от хода в чата. */
export type BuilderContext = {
  db: Db;
  models: ModelLayer;
  ownerId: string;
  /** Целият разговор, със съобщенията от строенето. */
  history: ChatMessage[];
  catalogue: CatalogueEntry[];
  /** Проверката на типовете и сборката на кода на панела. */
  buildPanel: PanelBuilder;
  emit: (event: ChatStreamEvent) => Promise<void>;
  onUsage?: ((role: ModelRole, usage: AgentUsage) => void) | undefined;
  embedder?: Embedder | null | undefined;
  /** Отделният чат на колега, в който е ходът (#212). Без него е главният чат. */
  chat?: string | null;
};

/** Отговор за записване в чата. */
export type BuildReply = { text: string; details: ReplyDetails };

/** Частите на спецификацията, които строителят пълни, по реда в резюмето. */
const PARTS = ["name", "description", "purposes", "recordTypes", "instructions", "panel"] as const;

/** Колко рунда въпроси има строителят при всяка подробност. */
const ROUNDS: Record<Detail, number> = { detailed: 8, medium: 4, short: 2, auto: 0 };
const DETAILS: Detail[] = ["detailed", "medium", "short", "auto"];

/** Колко пъти строителят може да предаде невалидна спецификация, преди да се откажем. */
export const MAX_SPEC_ATTEMPTS = 3;

/** Изричното „да“ на потребителя: само такова съобщение пуска строенето. */
const YES = /^\s*(да|добре|ок|окей|давай|дай|става|хайде|може|разбира се|yes|ok)(?![\p{L}\p{N}])/iu;

/** Разговорът без съобщенията от строенето: това е, което виждат KOLEGA и колегите. */
export function withoutBuilds(history: ChatMessage[]): ChatMessage[] {
  return history.filter((message) => message.buildId === undefined);
}

/**
 * Последното недовършено строене на собственика в този чат. `chat` е отделният чат на колега
 * (#212); без него е главният чат.
 */
export async function openBuild(
  db: Db,
  ownerId: string,
  chat: string | null = null,
): Promise<Build | undefined> {
  while (true) {
    const [row] = await db
      .select()
      .from(builds)
      .where(
        and(
          eq(builds.ownerId, ownerId),
          notInArray(builds.state, ["done", "cancelled"]),
          chat === null ? isNull(builds.chat) : eq(builds.chat, chat),
        ),
      )
      .orderBy(desc(builds.id))
      .limit(1);
    if (!row || !(await isStale(db, row))) {
      return row;
    }
    // Остаряла чернова се изхвърля: иначе връща махнатото от по-новите версии.
    await saveBuild(db, row.id, { state: "cancelled" });
  }
}

/** Чернова за промяна е остаряла, щом колегата вече е с друга версия от тази, от която е тръгнала. */
async function isStale(db: Db, build: Build): Promise<boolean> {
  if (build.moduleId === null || build.baseVersion === null) {
    return false;
  }
  const [module] = await db
    .select({ version: modules.currentVersion })
    .from(modules)
    .where(eq(modules.id, build.moduleId));
  return module !== undefined && module.version !== build.baseVersion;
}

/**
 * „Нов разговор“ (#180): строенето, което води строителят, става чернова. Не се губи:
 * KOLEGA знае за него и може да го продължи от същия въпрос.
 */
export async function pauseBuild(db: Db, ownerId: string): Promise<void> {
  await db
    .update(builds)
    .set({ state: "paused" })
    // Само строенето от главния чат: там KOLEGA може да го продължи.
    .where(and(eq(builds.ownerId, ownerId), eq(builds.state, "open"), isNull(builds.chat)));
}

async function saveBuild(db: Db, id: number, change: Partial<Build>) {
  await db.update(builds).set(change).where(eq(builds.id, id));
}

/** Какво още знае KOLEGA, когато има чернова. */
export function kolegaBuildNote(build: Build | undefined): string {
  return build?.state === "paused" ? t.builder.draftNote(build.request) : "";
}

/** Tools на KOLEGA за строенето: нов колега и продължаване на чернова. */
export function kolegaBuildTools(
  ctx: BuilderContext,
  build: Build | undefined,
): Record<string, AgentTool> {
  const lastUser = ctx.history.findLast((message) => message.role === "user");
  const tools: Record<string, AgentTool> = {
    [BUILD_TOOL]: {
      description: t.builder.buildTool,
      inputSchema: z.strictObject({
        request: z.string().trim().min(1).max(500),
        name: z.string().trim().min(1).max(60),
      }),
      final: true,
      execute: async (input: { request: string; name: string }) => {
        if (!YES.test(lastUser?.text ?? "")) {
          throw new Error(t.builder.notAgreed);
        }
        const existing = ctx.catalogue.find(
          (entry) => entry.name.toLowerCase() === input.name.toLowerCase(),
        );
        if (existing) {
          throw new Error(t.builder.exists(existing.name));
        }
        return { ok: true };
      },
    },
  };
  if (build?.state === "paused") {
    tools[RESUME_TOOL] = {
      description: t.builder.resumeTool,
      inputSchema: z.strictObject({}),
      final: true,
      execute: async () => ({ ok: true }),
    };
  }
  return tools;
}

/** Последното съобщение на строителя в това строене. */
function lastBuilderMessage(ctx: BuilderContext, build: Build): ChatMessage | undefined {
  return ctx.history.findLast(
    (message) => message.buildId === build.id && message.role === "assistant",
  );
}

/**
 * След KOLEGA: ако е извикал tool за строене, започва ново строене с въпроса колко подробно
 * да се пита или продължава черновата от същия въпрос.
 */
export async function afterKolega(
  ctx: BuilderContext,
  final: { toolName: string; input: unknown } | undefined,
  build: Build | undefined,
): Promise<BuildReply | undefined> {
  if (final?.toolName === BUILD_TOOL) {
    const { request } = final.input as { request: string };
    const [created] = await ctx.db
      .insert(builds)
      .values({ ownerId: ctx.ownerId, request, state: "open" })
      .returning();
    return detailQuestion((created as Build).id);
  }
  if (final?.toolName === RESUME_TOOL && build) {
    await saveBuild(ctx.db, build.id, { state: "open" });
    const last = lastBuilderMessage(ctx, build);
    if (!last) {
      return detailQuestion(build.id);
    }
    return {
      text: last.text,
      details: {
        buildId: build.id,
        ...(last.choices ? { choices: last.choices } : {}),
        // Без прегледа съобщението казва „Ето панела“, а панел няма.
        ...(last.panelPreview ? { panelPreview: last.panelPreview } : {}),
      },
    };
  }
  return undefined;
}

/**
 * След колега в главния чат (#64): `change_colleague` започва промяна на колегата със
 * строителя, а `revert_colleague` пита дали да върне предишната му версия.
 */
export async function afterColleague(
  ctx: BuilderContext,
  colleague: ChatColleague,
  final: { toolName: string; input: unknown } | undefined,
): Promise<BuildReply | undefined> {
  if (final?.toolName !== CHANGE_TOOL && final?.toolName !== REVERT_TOOL) {
    return undefined;
  }
  const scope = { ownerId: ctx.ownerId, moduleId: colleague.id };
  const current = await currentSpec(ctx.db, scope);
  if (!current) {
    return undefined;
  }
  const texts = t.builder.change;
  if (final.toolName === CHANGE_TOOL) {
    const { request, summary } = final.input as { request: string; summary: string };
    const [created] = await ctx.db
      .insert(builds)
      .values({
        ownerId: ctx.ownerId,
        request,
        summary,
        state: "open",
        // Промяната не пита колко подробно: строителят задава обикновено един въпрос.
        detail: "short",
        spec: draftOf(current.spec),
        moduleId: colleague.id,
        baseVersion: current.version,
        chat: ctx.chat ?? null,
      })
      .returning();
    const build = created as Build;
    const reply = await continueBuild(ctx, build);
    if (reply) {
      return reply;
    }
    // Строителят върна разговора: промяната не започва.
    await saveBuild(ctx.db, build.id, { state: "cancelled" });
    return { text: texts.cancelled, details: { colleague } };
  }

  const version = await findVersion(ctx.db, scope, current.version);
  const parent = version ? parentOf(version) : null;
  const target = parent === null ? undefined : await findVersion(ctx.db, scope, parent);
  if (!target) {
    return { text: texts.noPrevious, details: { colleague } };
  }
  const [created] = await ctx.db
    .insert(builds)
    .values({
      ownerId: ctx.ownerId,
      request: "",
      state: "open",
      detail: "auto",
      moduleId: colleague.id,
      baseVersion: current.version,
      revertTo: target.version,
      chat: ctx.chat ?? null,
    })
    .returning();
  const when = target.createdAt.toLocaleString("bg-BG", { dateStyle: "long", timeStyle: "short" });
  return {
    text: texts.confirmRevert(current.spec.name, when, target.summary),
    details: { buildId: (created as Build).id, choices: [texts.revertYes, texts.revertNo] },
  };
}

/** Колегата, когото променя строенето, с името от текущата му версия. */
async function changedColleague(ctx: BuilderContext, build: Build): Promise<ChatColleague> {
  const moduleId = build.moduleId as string;
  const current = await currentSpec(ctx.db, { ownerId: ctx.ownerId, moduleId });
  return { id: moduleId, name: current?.spec.name ?? "" };
}

/** Версията, от която тръгва промяната. Нов колега: `undefined`. */
async function baseOf(ctx: BuilderContext, build: Build) {
  if (build.moduleId === null || build.baseVersion === null) {
    return undefined;
  }
  const scope = { ownerId: ctx.ownerId, moduleId: build.moduleId };
  return findVersion(ctx.db, scope, build.baseVersion);
}

/** Бутоните под прегледа: винаги има и „Откажи“. */
function choicesFor(choices: string[]): string[] {
  return [...choices, t.builder.change.cancel];
}

/** Отговорът на въпроса дали да се върне предишната версия. Друго съобщение я отказва тихо. */
async function answerRevert(
  ctx: BuilderContext,
  build: Build,
  last: ChatMessage,
  offered: (choice: string) => boolean,
): Promise<BuildReply | undefined> {
  const texts = t.builder.change;
  const yes = offered(texts.revertYes);
  build.state = yes ? "done" : "cancelled";
  await saveBuild(ctx.db, build.id, { state: build.state });
  if (yes) {
    await tag(ctx, last, build);
    const scope = { ownerId: ctx.ownerId, moduleId: build.moduleId as string };
    await switchVersion(ctx.db, scope, build.revertTo as number);
    const colleague = await changedColleague(ctx, build);
    return { text: texts.reverted(colleague.name), details: { colleague } };
  }
  if (offered(texts.revertNo)) {
    await tag(ctx, last, build);
    return { text: texts.revertKept, details: { colleague: await changedColleague(ctx, build) } };
  }
  return undefined;
}

function detailQuestion(buildId: number): BuildReply {
  return {
    text: t.builder.detailQuestion,
    details: { buildId, choices: [...t.builder.detailChoices] },
  };
}

function normalized(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[.!„“"]/g, "");
}

function sameChoices(a: string[] | undefined, b: readonly string[]): boolean {
  return a !== undefined && a.length === b.length && a.every((value, index) => value === b[index]);
}

/**
 * Ход, докато строителят води разговора. Връща `undefined`, ако съобщението не е за
 * строенето: черновата остава, а отговаря KOLEGA.
 */
export async function continueBuild(
  ctx: BuilderContext,
  build: Build,
): Promise<BuildReply | undefined> {
  const last = ctx.history.at(-1);
  if (build.state !== "open" || last?.role !== "user") {
    return undefined;
  }
  const previous = lastBuilderMessage(ctx, build);
  const answer = normalized(last.text);
  // Има чернова на панела: резюмето е одобрено и вече се гледа панелът (#63).
  const panelStage = build.panelSource !== null;
  const offered = (choice: string) =>
    previous?.choices?.includes(choice) === true && answer === normalized(choice);

  if (build.revertTo !== null) {
    return answerRevert(ctx, build, last, offered);
  }
  // Отказана промяна не оставя нова версия (#64), а отказан нов колега не влиза в каталога.
  if (offered(t.builder.change.cancel)) {
    await tag(ctx, last, build);
    build.state = "cancelled";
    await saveBuild(ctx.db, build.id, { state: "cancelled" });
    return build.moduleId === null
      ? { text: t.builder.cancelled, details: { colleague: null } }
      : {
          text: t.builder.change.cancelled,
          details: { colleague: await changedColleague(ctx, build) },
        };
  }
  // Резюмето и прегледът на панела идват заедно: едно „Да“ включва колегата.
  if (panelStage && sameChoices(previous?.choices, choicesFor([t.builder.accept, t.builder.fix]))) {
    if (answer === normalized(t.builder.accept)) {
      await tag(ctx, last, build);
      return accept(ctx, build, true);
    }
    if (answer === normalized(t.builder.fix)) {
      await tag(ctx, last, build);
      return { text: t.builder.whatToFix, details: { buildId: build.id } };
    }
  }
  if (
    panelStage &&
    sameChoices(previous?.choices, choicesFor([t.builder.withoutPanel, t.builder.fix]))
  ) {
    if (answer === normalized(t.builder.withoutPanel)) {
      await tag(ctx, last, build);
      return accept(ctx, build, false);
    }
    if (answer === normalized(t.builder.fix)) {
      await tag(ctx, last, build);
      return { text: t.builder.whatToFix, details: { buildId: build.id } };
    }
  }
  if (build.detail === null && sameChoices(previous?.choices, t.builder.detailChoices)) {
    const index = t.builder.detailChoices.findIndex((choice) =>
      answer.startsWith(normalized(choice)),
    );
    const detail = DETAILS[index];
    if (detail) {
      build.detail = detail;
      await saveBuild(ctx.db, build.id, { detail });
    }
  }

  const reply = await runBuilder(ctx, build, last);
  if (reply === undefined) {
    build.state = "paused";
    await saveBuild(ctx.db, build.id, { state: "paused" });
    return undefined;
  }
  await tag(ctx, last, build);
  return reply;
}

/** Съобщението на потребителя става част от строенето: KOLEGA вече не го вижда. */
async function tag(ctx: BuilderContext, message: ChatMessage, build: Build) {
  await ctx.db
    .update(chatMessages)
    .set({ buildId: build.id })
    .where(eq(chatMessages.id, message.id));
  message.buildId = build.id;
}

/**
 * Пише кода на панела от готовата спецификация и показва прегледа му. Ако кодът не
 * се събере и след всички опити, колегата може да се включи без панел, а черновата
 * на панела остава. `intro` е резюмето или разликата над прегледа. `shown` е панелът,
 * който потребителят вече гледа, с желанието му: новият код тръгва от него.
 */
async function writePanel(
  ctx: BuilderContext,
  build: Build,
  options: { intro?: string; shown?: { source: string; wish: string } | undefined } = {},
): Promise<BuildReply> {
  await ctx.emit({ type: "writer", colleague: BUILDER });
  await ctx.emit({ type: "text-delta", text: t.builder.buildingPanel });
  // Промяна на готов колега: новият панел тръгва от кода на текущия със заявката (#64).
  const base = options.shown ? null : (await baseOf(ctx, build))?.panelSource;
  const withIntro = (text: string) => (options.intro ? `${options.intro}\n\n${text}` : text);
  const generated = await generatePanel({
    model: ctx.models.modelFor("codegen"),
    spec: renderModuleSpec(build.spec),
    catalog: await panelCatalog(),
    buildPanel: ctx.buildPanel,
    change: options.shown ?? (base ? { source: base, wish: build.request } : undefined),
    onUsage: (usage) => ctx.onUsage?.("codegen", usage),
  });
  build.panelSource = generated.source;
  build.panelHtml = generated.ok ? generated.html : null;
  await saveBuild(ctx.db, build.id, {
    panelSource: build.panelSource,
    panelHtml: build.panelHtml,
  });
  if (!generated.ok) {
    return {
      text: withIntro(t.builder.panelGaveUp),
      details: {
        buildId: build.id,
        choices: choicesFor([t.builder.withoutPanel, t.builder.fix]),
      },
    };
  }
  return {
    text: withIntro(build.moduleId === null ? t.builder.panelReady : t.builder.change.panelReady),
    details: {
      buildId: build.id,
      choices: choicesFor([t.builder.accept, t.builder.fix]),
      panelPreview: await panelBuildKey(generated.source),
    },
  };
}

/**
 * „Да“: колегата влиза в каталога, а KOLEGA получава само кратко резюме.
 * Спецификацията и кодът на панела са една версия на колегата.
 */
async function accept(ctx: BuilderContext, build: Build, withPanel: boolean): Promise<BuildReply> {
  const markdown = renderModuleSpec(build.spec);
  const panelSource = withPanel ? (build.panelSource ?? undefined) : undefined;
  const base = await baseOf(ctx, build);
  if (base) {
    // Промяна (#64): нова версия от тази, от която е тръгнала, после махнатите полета изчезват.
    const scope = { ownerId: ctx.ownerId, moduleId: base.moduleId };
    // Едната транзакция: ако махането на полетата се провали, новата версия също отпада (#167).
    await ctx.db.transaction(async (tx) => {
      await addVersion(tx, scope, {
        markdown,
        panelSource: panelSource ?? null,
        parent: base.version,
        summary: build.summary ?? build.request,
      });
      await dropRemovedFields(
        tx,
        scope,
        parseModuleSpec(base.specMarkdown),
        parseModuleSpec(markdown),
      );
    });
    await saveBuild(ctx.db, build.id, { state: "done" });
    const colleague = await changedColleague(ctx, build);
    return { text: t.builder.change.done(colleague.name), details: { colleague } };
  }
  const loaded = await loadModuleSpec(ctx.db, { ownerId: ctx.ownerId, markdown, panelSource });
  // Документите, които строителят е чел, остават като данни на новия колега (#70).
  await ctx.db
    .update(documents)
    .set({ moduleId: loaded.moduleId })
    .where(and(eq(documents.ownerId, ctx.ownerId), eq(documents.buildId, build.id)));
  await saveBuild(ctx.db, build.id, { state: "done" });
  return {
    text: t.builder.done(loaded.spec.name, loaded.spec.description),
    details: { colleague: null },
  };
}

/** Колко рунда въпроси е задал вече строителят: различните му въпроси без бутони. */
function questionsAsked(transcript: ChatMessage[]): number {
  const own = new Set<string>([t.builder.whatToFix, t.builder.gaveUp]);
  const questions = transcript.filter(
    (message) => message.role === "assistant" && !message.choices && !own.has(message.text),
  );
  return new Set(questions.map((message) => message.text)).size;
}

const fieldInput = z.object({
  name: z.string(),
  type: z.string(),
  required: z.boolean().optional(),
  options: z.array(z.string()).optional(),
});

const updateInput = z.strictObject({
  name: z.string().optional(),
  description: z.string().optional(),
  recordTypes: z.array(z.object({ name: z.string(), fields: z.array(fieldInput) })).optional(),
  purposes: z.array(z.string()).optional(),
  instructions: z.string().optional(),
  panel: z.string().optional(),
  proposed: z.array(z.enum(PARTS)).optional(),
});

const panelInput = z.strictObject({
  wish: z.string().trim().min(1).max(1000),
  panel: z.string().trim().min(1).max(2000).optional(),
});

/** Строителят в отделен контекст: неговите инструкции, черновата и само разговорът за строенето. */
async function runBuilder(
  ctx: BuilderContext,
  build: Build,
  last: ChatMessage,
): Promise<BuildReply | undefined> {
  const transcript = [
    ...ctx.history.filter((message) => message.buildId === build.id),
    ...(last.buildId === undefined ? [last] : []),
  ];
  const detail = build.detail ?? "unknown";
  const base = await baseOf(ctx, build);
  const before = base ? parseModuleSpec(base.specMarkdown) : undefined;
  const changeScope = base ? { ownerId: ctx.ownerId, moduleId: base.moduleId } : undefined;
  // При промяна строителят задава обикновено един въпрос (#64).
  const rounds = base ? 1 : build.detail === null ? ROUNDS.medium : ROUNDS[build.detail];
  let failures = 0;
  let gaveUp = false;
  // Потребителят вече гледа прегледа на панела: желание само за панела не минава пак през резюмето.
  const shownSource = build.panelSource;
  const panelShown = shownSource !== null;
  /** Панелът, който потребителят гледа, с това, което иска да се смени. */
  const shown = (wish: string) =>
    shownSource === null ? undefined : { source: shownSource, wish };

  const tools: Record<string, AgentTool> = {
    [UPDATE_TOOL]: {
      description: t.builder.updateTool,
      inputSchema: updateInput,
      strict: false,
      execute: async (input: z.infer<typeof updateInput>) => {
        const { proposed = [], ...parts } = input;
        const changed = Object.keys(parts);
        build.spec = { ...build.spec, ...parts } as SpecDraft;
        build.proposed = [
          ...build.proposed.filter((part) => !changed.includes(part)),
          ...proposed.filter((part) => changed.includes(part)),
        ];
        // Панелът е писан по старата спецификация: след новото резюме се пише наново.
        build.panelSource = null;
        build.panelHtml = null;
        await saveBuild(ctx.db, build.id, {
          spec: build.spec,
          proposed: build.proposed,
          panelSource: null,
          panelHtml: null,
        });
        return { ok: true };
      },
    },
    [FINISH_TOOL]: {
      description: t.builder.finishTool,
      inputSchema: z.strictObject({}),
      final: true,
      execute: async () => {
        // При промяна името е на самия колега, затова не се брои за заето.
        const others = ctx.catalogue.filter((entry) => entry.moduleId !== build.moduleId);
        let problem = checkSpec(build.spec, others);
        if (problem === undefined && before && changeScope) {
          const after = parseModuleSpec(renderModuleSpec(build.spec));
          problem = await changeProblem(ctx.db, changeScope, before, after);
        }
        if (problem === undefined) {
          return { ok: true };
        }
        failures += 1;
        if (failures >= MAX_SPEC_ATTEMPTS) {
          gaveUp = true;
          return { ok: false };
        }
        throw new Error(problem);
      },
    },
    [RETURN_TOOL]: returnTool(),
  };
  if (panelShown) {
    tools[PANEL_TOOL] = {
      description: t.builder.panelTool,
      inputSchema: panelInput,
      final: true,
      execute: async (input: z.infer<typeof panelInput>) => {
        if (build.panelSource === null) {
          throw new Error(t.builder.panelStale);
        }
        if (input.panel !== undefined) {
          build.spec = { ...build.spec, panel: input.panel };
          await saveBuild(ctx.db, build.id, { spec: build.spec });
        }
        return { ok: true };
      },
    };
  }

  // Целият разговор с KOLEGA и колегите: без него строителят не знае какво е искано и отказано.
  const conversation = await conversationText({
    messages: withoutBuilds(ctx.history).filter((message) => message.id !== last.id),
    model: ctx.models.modelFor("builder"),
    onUsage: (usage) => ctx.onUsage?.("builder", usage),
  });
  const request = before
    ? t.builder.change.requestMessage(before.name, build.request)
    : t.builder.requestMessage(build.request);
  const messages: ModelMessage[] = [
    {
      role: "user",
      content:
        conversation === "" ? request : t.builder.conversation.message(conversation, request),
    },
    ...transcript.map((message) => ({ role: message.role, content: message.text })),
  ];

  // Документите, дадени по време на строенето: строителят ги чете като колега (#70).
  const scope = { ownerId: ctx.ownerId, buildId: build.id };
  const given = await documentContext(ctx.db, scope);
  if (given.search) {
    Object.assign(tools, documentTools(ctx.db, ctx.embedder ?? null, scope));
  }

  const pending: Promise<void>[] = [];
  let announced = false;
  const reply = await runAgent({
    model: ctx.models.modelFor("builder"),
    label: "builder",
    instructions: withDocuments(
      t.builder.instructions({
        voice: await loadVoice(ctx.db, ctx.ownerId),
        // Кратката памет за потребителя: общата памет на KOLEGA, само за четене.
        memory: (await listFacts(ctx.db, { ownerId: ctx.ownerId, moduleId: null })).map(
          (fact) => fact.text,
        ),
        request: build.request,
        detail: t.builder.detailLevels[detail],
        questionsLeft: Math.max(0, rounds - questionsAsked(transcript)),
        spec: JSON.stringify(build.spec, null, 2),
        proposed: build.proposed,
        change: before?.name,
        panelShown,
      }),
      given.text,
    ),
    messages,
    tools,
    onTextDelta: (text) => {
      if (!announced) {
        announced = true;
        pending.push(ctx.emit({ type: "writer", colleague: BUILDER }));
      }
      pending.push(ctx.emit({ type: "text-delta", text }));
    },
  });
  await Promise.all(pending);
  ctx.onUsage?.("builder", reply.usage);

  if (reply.final?.toolName === RETURN_TOOL) {
    return undefined;
  }
  if (gaveUp) {
    return { text: t.builder.gaveUp, details: { buildId: build.id } };
  }
  if (reply.final?.toolName === PANEL_TOOL) {
    const { wish } = reply.final.input as z.infer<typeof panelInput>;
    return writePanel(ctx, build, { shown: shown(wish) });
  }
  if (reply.final?.toolName === FINISH_TOOL) {
    // Строи се веднага: потребителят вижда резюмето (при промяна само разликата) и прегледа заедно.
    const after = parseModuleSpec(renderModuleSpec(build.spec));
    const intro =
      before && changeScope
        ? await diffText(ctx.db, changeScope, before, after)
        : summary(after, build.proposed);
    return writePanel(ctx, build, { intro, shown: shown(last.text) });
  }
  // Прегледът още чака отговор: бутоните остават и под обикновен отговор на строителя.
  const waiting =
    build.panelSource === null
      ? {}
      : {
          choices: choicesFor([
            build.panelHtml === null ? t.builder.withoutPanel : t.builder.accept,
            t.builder.fix,
          ]),
        };
  return { text: reply.text, details: { buildId: build.id, ...waiting } };
}

/** Проверката със Zod на цялата спецификация. Връща грешката с думи или нищо. */
export function checkSpec(draft: SpecDraft, catalogue: CatalogueEntry[]): string | undefined {
  try {
    const spec = parseModuleSpec(renderModuleSpec(draft));
    const taken = catalogue.find((entry) => entry.name.toLowerCase() === spec.name.toLowerCase());
    return taken ? t.builder.nameTaken(taken.name) : undefined;
  } catch (error) {
    if (error instanceof SpecError) {
      return error.message;
    }
    throw error;
  }
}

/** Резюмето с прости думи, с отбелязано кое е решил строителят сам. */
export function summary(spec: ModuleSpec, proposed: string[]): string {
  const mark = (part: (typeof PARTS)[number]) =>
    proposed.includes(part) ? t.builder.proposedMark : "";
  return t.builder.summary({
    name: spec.name,
    why: spec.description,
    purposes: spec.purposes,
    records: spec.recordTypes.map(
      (type) => `${type.name}: ${type.fields.map((field) => field.name).join(", ")}`,
    ),
    panel: spec.panel,
    marks: {
      name: mark("name"),
      why: mark("description"),
      purposes: mark("purposes"),
      records: mark("recordTypes"),
      panel: mark("panel"),
    },
  });
}
