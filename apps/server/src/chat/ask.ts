import type { ChatAsk, ModelRole } from "@kolega/shared";
import { z } from "zod";
import { openDataEntry } from "../data/entry.ts";
import type { Db } from "../db/client.ts";
import { t } from "../i18n/bg.ts";
import type { ModelLayer } from "../models/layer.ts";
import { type CatalogueEntry, currentSpec } from "../modules/store.ts";
import { type AgentTool, type AgentUsage, runAgent } from "./agent.ts";
import { describeRecordTypes, recordTools } from "./colleague-tools.ts";
import { colleagueInstructions, KOLEGA_NAME } from "./colleagues.ts";

/**
 * Въпрос към колега (#65). Колегите не четат чужди данни, а се питат: питаният отговаря
 * от своите данни в отделен контекст, а питащият получава само краткия отговор.
 */

/** С този tool колега или KOLEGA пита друг колега. */
export const ASK_TOOL = "ask_colleague";
/** С този tool се вижда за какво е друг колега и какви записи пази, без самите записи. */
export const DESCRIBE_TOOL = "describe_colleague";
/**
 * Колко пъти един и същ колега може да бъде питан в един ход. Следващият въпрос се спира.
 * Ходът свършва с отговора, затова всяко ново съобщение на потребителя нулира брояча (#171).
 */
export const MAX_ASKS = 10;
/**
 * Стъпки на агента в разговор, в който може да пита колеги: всеки въпрос е една стъпка,
 * затова границата е над MAX_ASKS с място за другите tools и за отговора.
 */
export const ASK_MAX_STEPS = MAX_ASKS + 6;

/** Питаният само чете: писането в чужди данни е следващото парче. */
const READ_TOOLS = new Set(["list_records", "list_goals"]);

/** Веригата от въпроси в един ход: общият брояч и всичко, което трябва на питания. */
export type AskChain = {
  db: Db;
  models: ModelLayer;
  now: () => Date;
  ownerId: string;
  catalogue: CatalogueEntry[];
  /** Вика се при всеки въпрос, преди питаният да започне. */
  onAsked: (ask: ChatAsk) => Promise<void>;
  onUsage?: ((role: ModelRole, usage: AgentUsage) => void) | undefined;
  /** Всички въпроси в хода по реда им. */
  asks: ChatAsk[];
  /** Колко пъти е питан всеки колега (по модул). */
  counts: Map<string, number>;
};

export function createAskChain(options: Omit<AskChain, "asks" | "counts">): AskChain {
  return { ...options, asks: [], counts: new Map() };
}

/** Кого може да пита питащият: всички без него и без пропуснатите (по модул). */
function othersOf(
  chain: AskChain,
  asker: CatalogueEntry | null,
  skip: ReadonlySet<string> = new Set(),
): CatalogueEntry[] {
  return chain.catalogue.filter(
    (entry) => entry.moduleId !== asker?.moduleId && !skip.has(entry.moduleId),
  );
}

/** Какво се добавя към инструкциите на питащия. Празно, ако няма кого да пита. */
export function askInstructions(
  chain: AskChain,
  asker: CatalogueEntry | null,
  skip?: ReadonlySet<string>,
): string {
  const others = othersOf(chain, asker, skip);
  if (others.length === 0) {
    return "";
  }
  // KOLEGA вече вижда каталога в своите инструкции.
  return (asker === null ? t.ask.kolega : t.ask.colleague(others)).join("\n");
}

/**
 * Tools за питане на другите колеги. Приемат само имена от каталога без самия питащ.
 * Колега без други колеги не получава нищо. `skip` маха колеги, които вече са казали,
 * че съобщението не е за тях.
 */
export function askTools(
  chain: AskChain,
  asker: CatalogueEntry | null,
  skip?: ReadonlySet<string>,
): Record<string, AgentTool> {
  const others = othersOf(chain, asker, skip);
  if (others.length === 0) {
    return {};
  }
  const colleague = z.enum(others.map((entry) => entry.name) as [string, ...string[]]);
  const find = (name: string) => others.find((entry) => entry.name === name) as CatalogueEntry;

  const describe: AgentTool = {
    description: t.ask.describeTool,
    inputSchema: z.strictObject({ colleague }),
    execute: async ({ colleague: name }: { colleague: string }) => {
      const target = find(name);
      const current = await currentSpec(chain.db, {
        ownerId: chain.ownerId,
        moduleId: target.moduleId,
      });
      if (!current) {
        throw new Error(`Колегата „${name}“ няма спецификация.`);
      }
      // Само описанието: без инструкциите и без записите на колегата.
      return {
        name: current.spec.name,
        description: current.spec.description,
        purposes: current.spec.purposes,
        recordTypes: describeRecordTypes(current.spec),
      };
    },
  };

  const ask: AgentTool = {
    description: t.ask.askTool,
    inputSchema: z.strictObject({ colleague, question: z.string().min(1) }),
    execute: async ({ colleague: name, question }: { colleague: string; question: string }) => {
      const target = find(name);
      const count = (chain.counts.get(target.moduleId) ?? 0) + 1;
      if (count > MAX_ASKS) {
        // Не е грешка: питащият научава, че е спрян, и отговаря с каквото има.
        return { stopped: true, note: t.ask.stopped(target.name, MAX_ASKS) };
      }
      chain.counts.set(target.moduleId, count);
      const entry = { from: asker?.name ?? KOLEGA_NAME, to: target.name };
      chain.asks.push(entry);
      await chain.onAsked(entry);
      // На питащия се връща само отговорът.
      return { answer: await answer(chain, target, entry.from, question) };
    },
  };

  return { [ASK_TOOL]: ask, [DESCRIBE_TOOL]: describe };
}

/**
 * Питаният отговаря в отделен контекст: своите инструкции, своите записи (само за четене)
 * и само въпроса, без разговора с потребителя. Може да пита и други колеги по същата верига.
 */
async function answer(
  chain: AskChain,
  target: CatalogueEntry,
  askerName: string,
  question: string,
): Promise<string> {
  const scope = { ownerId: chain.ownerId, moduleId: target.moduleId };
  const [current, entry] = await Promise.all([
    currentSpec(chain.db, scope),
    openDataEntry(chain.db, scope),
  ]);
  if (!current) {
    throw new Error(`Колегата „${target.name}“ няма спецификация.`);
  }
  const own = Object.entries(recordTools(entry, current.spec)).filter(([name]) =>
    READ_TOOLS.has(name),
  );
  const instructions = [
    colleagueInstructions(current.spec, { now: chain.now(), canReturn: false }),
    askInstructions(chain, target),
    t.ask.answering(askerName),
  ]
    .filter((part) => part !== "")
    .join("\n");
  const reply = await runAgent({
    model: chain.models.modelFor("colleague"),
    instructions,
    messages: [{ role: "user", content: question }],
    tools: { ...Object.fromEntries(own), ...askTools(chain, target) },
    maxSteps: ASK_MAX_STEPS,
  });
  chain.onUsage?.("colleague", reply.usage);
  return reply.text.trim() || t.ask.noAnswer;
}
