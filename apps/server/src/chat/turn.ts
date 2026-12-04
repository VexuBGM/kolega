import type { ChatColleague, ChatMessage, ChatStreamEvent, ModelRole } from "@kolega/shared";
import type { ModelMessage } from "ai";
import {
  afterColleague,
  afterKolega,
  type BuilderContext,
  continueBuild,
  kolegaBuildNote,
  kolegaBuildTools,
  openBuild,
  withoutBuilds,
} from "../builder/builder.ts";
import { changeTools } from "../builder/change.ts";
import { openDataEntry } from "../data/entry.ts";
import type { Db } from "../db/client.ts";
import { documentContext, withDocuments } from "../documents/context.ts";
import type { Embedder } from "../documents/embeddings.ts";
import { documentTools } from "../documents/search.ts";
import { t } from "../i18n/bg.ts";
import { openMemory } from "../memory/agent-memory.ts";
import type { ModelLayer } from "../models/layer.ts";
import { modelsOf } from "../models/settings.ts";
import { type CatalogueEntry, currentSpec, listCatalogue } from "../modules/store.ts";
import { buildPanel, type PanelBuilder } from "../panel/build.ts";
import { type AgentResult, type AgentTool, type AgentUsage, runAgent } from "./agent.ts";
import { ASK_MAX_STEPS, askInstructions, askTools, createAskChain } from "./ask.ts";
import { recordTools } from "./colleague-tools.ts";
import {
  calledByName,
  colleagueInstructions,
  HANDOFF_TOOL,
  handoffTool,
  KOLEGA_NAME,
  RETURN_TOOL,
  returnTool,
} from "./colleagues.ts";
import { kolegaInstructions, loadVoice } from "./kolega.ts";
import { createProposals, proposalNews } from "./proposals.ts";
import {
  addMessage,
  ensureConversation,
  listBuildMessages,
  listMessages,
  type ReplyDetails,
} from "./store.ts";

export type TurnDeps = {
  db: Db;
  models: ModelLayer;
  /** Часовникът: от него колегата знае коя дата е днес. */
  now: () => Date;
  /** Embedding моделът за търсенето в големите документи. Без него се търси само по думи. */
  embedder?: Embedder | null;
  /** Сборката на панела, която строителят ползва за новия колега. По подразбиране истинската. */
  buildPanel?: PanelBuilder;
};

export type TurnResult = {
  /** Съобщенията, записани в този ход, по реда им. Последното е отговорът. */
  messages: ChatMessage[];
};

/**
 * Разговорът във вида, в който го чете моделът. Представянето в началото се пропуска:
 * то е в инструкциите, а разговорът за модела започва със съобщение на потребителя.
 * Отговорите на други участници носят името им, за да се знае кой какво е казал.
 */
function toModelMessages(history: ChatMessage[], reader: ChatColleague | null): ModelMessage[] {
  const firstUser = history.findIndex((message) => message.role === "user");
  return history.slice(Math.max(firstUser, 0)).map((message) => {
    const writer = message.colleague ?? null;
    const own = message.role === "user" || writer?.id === reader?.id;
    return {
      role: message.role,
      content: own ? message.text : `[${writer?.name ?? KOLEGA_NAME}] ${message.text}`,
    };
  });
}

/** Текущият разговор заедно със съобщенията от строенето отпреди него, по реда на писане. */
function withBuild(current: ChatMessage[], build: ChatMessage[]): ChatMessage[] {
  const shown = new Set(current.map((message) => message.id));
  const earlier = build.filter((message) => !shown.has(message.id));
  return [...earlier, ...current].sort((a, b) => a.id - b.id);
}

/**
 * Един ход в чата: отговор на последното съобщение на потребителя.
 *
 * Започва активният участник: този, когото потребителят е повикал по име, а иначе авторът
 * на последния отговор. KOLEGA вижда само каталога и може да предаде разговора; колегата
 * получава инструкциите и tools си чак тук и може да върне разговора. Всеки участва най-много
 * веднъж в един ход, затова предаването не може да се завърти в кръг.
 */
export async function runTurn(
  deps: TurnDeps,
  ownerId: string,
  options: {
    emit?: (event: ChatStreamEvent) => Promise<void>;
    /** Вика се след всяко извикване на агент, и когато ходът после се провали. */
    onUsage?: (role: ModelRole, usage: AgentUsage) => void;
    /**
     * Отделният чат на този колега (#67): отговаря само той, без KOLEGA и без предаване.
     * Записите и паметта са общи с главния чат, съобщенията са отделни.
     */
    chat?: string;
    /**
     * Разговорът, в който се отговаря (#210). Моделът вижда само неговите съобщения.
     * Без него е текущият разговор на чата.
     */
    conversation?: number;
  } = {},
): Promise<TurnResult> {
  const emit = options.emit ?? (async () => {});
  const chat = options.chat ?? null;
  const conversation = options.conversation ?? (await ensureConversation(deps.db, ownerId, chat));
  const [current, catalogue, build, models] = await Promise.all([
    listMessages(deps.db, ownerId, chat, conversation),
    listCatalogue(deps.db, ownerId),
    // Строенето е само в главния чат, не в отделния чат на колега.
    chat === null ? openBuild(deps.db, ownerId) : undefined,
    // Изборът от настройките важи от следващия ход.
    modelsOf(deps.db, deps.models, ownerId),
  ]);
  // Строенето може да е започнало преди „Нов разговор“ (#180): строителят вижда целия си разговор.
  const all = build
    ? withBuild(current, await listBuildMessages(deps.db, ownerId, build.id))
    : current;
  // Строителят е в същия чат, но разговорът с него не влиза в контекста на KOLEGA и колегите.
  const builder: BuilderContext = {
    ...deps,
    buildPanel: deps.buildPanel ?? buildPanel,
    models,
    ownerId,
    history: all,
    catalogue,
    emit,
    onUsage: options.onUsage,
  };
  const history = withoutBuilds(all);
  const saved: ChatMessage[] = [];
  /** Казаното преди предаване. Записва се чак с отговора, за да може неуспешен ход да се опита пак. */
  const kept: { text: string; colleague: ChatColleague | null }[] = [];
  /** Кои колеги вече са участвали в този ход. */
  const took = new Set<string>();
  // В отделния чат на колега няма към кого да върне разговора. Да пита други колеги (#65)
  // обаче може и там: това е умение на колегата, не на главния чат.
  let kolegaTook = chat !== null;
  /** Въпросите между колегите в този ход (#65). */
  const chain = createAskChain({
    ...deps,
    models,
    ownerId,
    catalogue,
    onAsked: (ask) => emit({ type: "asked", ask }),
    onUsage: options.onUsage,
  });
  /** Предложенията за записи при други колеги в този ход (#66). */
  const proposals = createProposals({ db: deps.db, ownerId, catalogue });

  const lastUser = history.findLast((message) => message.role === "user");
  const lastReply = history.findLast((message) => message.role === "assistant");
  const called = lastUser ? calledByName(lastUser.text, catalogue) : undefined;
  const activeId = chat ?? (called === undefined ? lastReply?.colleague?.id : called?.moduleId);
  let active: CatalogueEntry | null =
    catalogue.find((entry) => entry.moduleId === activeId) ?? null;
  if (chat !== null && active === null) {
    throw new Error("Колегата на този чат го няма.");
  }

  async function save(text: string, details: ReplyDetails) {
    const message = await addMessage(deps.db, ownerId, "assistant", text, {
      ...details,
      chat,
      conversation,
    });
    saved.push(message);
    return message;
  }

  async function run(
    role: ModelRole,
    writer: ChatColleague | null,
    agent: {
      instructions: Parameters<typeof runAgent>[0]["instructions"];
      tools: Record<string, AgentTool>;
    },
  ): Promise<AgentResult> {
    const pending: Promise<void>[] = [];
    let announced = false;
    const reply = await runAgent({
      model: models.modelFor(role),
      label: writer?.name ?? role,
      instructions: agent.instructions,
      messages: toModelMessages(history, writer),
      tools: agent.tools,
      maxSteps: ASK_MAX_STEPS,
      onTextDelta: (text) => {
        if (!announced) {
          announced = true;
          pending.push(emit({ type: "writer", colleague: writer }));
        }
        pending.push(emit({ type: "text-delta", text }));
      },
    });
    await Promise.all(pending);
    options.onUsage?.(role, reply.usage);
    return reply;
  }

  /**
   * Записва съобщенията от хода и обявява края на отговора. Казаното преди предаване
   * остава като отделно съобщение на този, който го е казал.
   */
  async function finish(text: string, details: ReplyDetails): Promise<TurnResult> {
    if (text.trim() === "") {
      throw new Error("Моделът върна празен отговор.");
    }
    for (const earlier of kept) {
      const message = await save(earlier.text, { colleague: earlier.colleague });
      await emit({ type: "message", message });
    }
    const asks = chain.asks.length > 0 ? { asks: chain.asks } : {};
    const reply = await proposals.attach(await save(text, { ...details, ...asks }));
    await emit({ type: "done", message: reply });
    return { messages: saved };
  }

  function keep(text: string, colleague: ChatColleague | null) {
    if (text.trim() !== "") {
      kept.push({ text, colleague });
    }
  }

  if (build) {
    const answer = await continueBuild(builder, build);
    if (answer) {
      return finish(answer.text, answer.details);
    }
  }

  while (true) {
    if (active === null) {
      kolegaTook = true;
      const offered = catalogue.filter((entry) => !took.has(entry.moduleId));
      const memory = await openMemory(deps.db, { ownerId, moduleId: null });
      const reply = await run("kolega", null, {
        instructions:
          memory.instructions(kolegaInstructions(await loadVoice(deps.db, ownerId), catalogue)) +
          kolegaBuildNote(build) +
          askInstructions(chain, null, took),
        tools: {
          ...(offered.length > 0 ? { [HANDOFF_TOOL]: handoffTool(offered) } : {}),
          ...memory.tools,
          ...kolegaBuildTools(builder, build),
          ...askTools(chain, null, took),
        },
      });
      const building = await afterKolega(builder, reply.final, build);
      if (building) {
        keep(reply.text, null);
        return finish(building.text, building.details);
      }
      if (reply.final?.toolName !== HANDOFF_TOOL) {
        return finish(reply.text, { colleague: null });
      }
      const { colleagues } = reply.final.input as { colleagues: string[] };
      const names = [...new Set(colleagues)];
      const next = offered.find((entry) => entry.name === names[0]);
      if (names.length > 1 || !next) {
        // Няколко подходящи: потребителят избира с бутон, а бутонът праща името.
        return finish(reply.text.trim() === "" ? t.kolega.chooseColleague : reply.text, {
          colleague: null,
          choices: names,
        });
      }
      keep(reply.text, null);
      active = next;
      continue;
    }

    took.add(active.moduleId);
    const colleague = { id: active.moduleId, name: active.name };
    const scope = { ownerId, moduleId: active.moduleId };
    // Инструкциите и tools на колегата се зареждат чак сега, при предаването.
    const [current, entry, memory, news, documents] = await Promise.all([
      currentSpec(deps.db, scope),
      openDataEntry(deps.db, scope),
      openMemory(deps.db, scope),
      proposalNews(deps.db, scope),
      documentContext(deps.db, scope),
    ]);
    if (!current) {
      throw new Error(`Модулът на колегата „${active.name}“ няма спецификация.`);
    }
    const canReturn = !kolegaTook;
    const reply = await run("colleague", colleague, {
      instructions: withDocuments(
        memory.instructions(colleagueInstructions(current.spec, { now: deps.now(), canReturn })) +
          askInstructions(chain, active) +
          proposals.instructions(active) +
          news.instructions +
          // Промяната и отмяната минават през строителя, а той е само в главния чат (#64).
          (chat === null ? t.builder.change.forColleague.join("\n") : ""),
        documents.text,
      ),
      tools: {
        ...recordTools(entry, current.spec),
        ...(documents.search ? documentTools(deps.db, deps.embedder ?? null, scope) : {}),
        ...askTools(chain, active),
        ...proposals.tools(active),
        ...(canReturn ? { [RETURN_TOOL]: returnTool() } : {}),
        ...memory.tools,
        ...(chat === null ? changeTools() : {}),
      },
    });
    // Съдбата на предложенията се казва само веднъж.
    await news.seen();
    const changing = await afterColleague(builder, colleague, reply.final);
    if (changing) {
      keep(reply.text, colleague);
      return finish(changing.text, changing.details);
    }
    if (reply.final?.toolName !== RETURN_TOOL) {
      return finish(reply.text, { colleague });
    }
    keep(reply.text, colleague);
    active = null;
  }
}
