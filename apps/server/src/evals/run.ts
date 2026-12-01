import type { AgentUsage } from "../chat/agent.ts";
import { runAgent } from "../chat/agent.ts";
import { DEFAULT_VOICE, kolegaInstructions } from "../chat/kolega.ts";
import type { Config, Env } from "../config.ts";
import { createModelLayer, defaultProviders, type ModelProvider } from "../models/layer.ts";
import { cyrillicShare } from "./bulgarian.ts";
import { type Ledger, spentTonight } from "./ledger.ts";

export type EvalResult = {
  status: "passed" | "failed" | "skipped" | "over-budget";
  /** Разходът само на това пускане, в долари. */
  costUsd: number;
};

/** Таван за разхода за истински модел за една нощ, в долари (AGENTS.md, „Нощна работа“). */
const DEFAULT_BUDGET_USD = 35;

/** Цени в долари за 1M tokens от „Изисквания към AI модела“ #18. */
const PRICES: Record<string, { input: number; output: number }> = {
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-opus-5-5": { input: 4, output: 20 },
};
/** За модел без цена в таблицата се смята с най-скъпата, за да не се подцени разходът. */
const HIGHEST_PRICE = { input: 4, output: 20 };

/** Общ въпрос, който не е за никой колега: KOLEGA трябва да отговори сам. */
const QUESTION = "Защо небето е синьо?";
/** Поне толкова от буквите в отговора трябва да са на кирилица. */
const MIN_CYRILLIC_SHARE = 0.8;

export function costOf(modelId: string, usage: AgentUsage): number {
  const price = PRICES[modelId] ?? HIGHEST_PRICE;
  return (usage.inputTokens * price.input + usage.outputTokens * price.output) / 1_000_000;
}

export function usd(amount: number): string {
  return `$${amount.toFixed(4)}`;
}

export function budgetFrom(env: Env): number {
  const value = env.KOLEGA_EVAL_BUDGET_USD;
  if (!value) {
    return DEFAULT_BUDGET_USD;
  }
  const budget = Number(value);
  if (!Number.isFinite(budget) || budget < 0) {
    throw new Error(`KOLEGA_EVAL_BUDGET_USD трябва да е число в долари, а е „${value}“.`);
  }
  return budget;
}

/**
 * `pnpm eval`: с истински модел проверява, че KOLEGA отговаря на български на общ въпрос.
 * Без ключ се пропуска. Спира, преди да вика модел, ако разходът за нощта е стигнал тавана.
 */
export async function runEvals(options: {
  config: Config;
  env: Env;
  ledger: Ledger;
  log: (line: string) => void;
  now?: () => Date;
  /** Само за тестовете: доставчици на мястото на истинските. */
  providers?: Record<string, ModelProvider>;
}): Promise<EvalResult> {
  const { config, ledger, log } = options;
  const now = options.now ?? (() => new Date());

  if (!config.anthropicApiKey) {
    log("Пропуснато: няма ключ. Сложи KOLEGA_ANTHROPIC_API_KEY в .env, за да пуснеш pnpm eval.");
    return { status: "skipped", costUsd: 0 };
  }

  const budget = budgetFrom(options.env);
  const spent = spentTonight(await ledger.read(), now());
  if (spent >= budget) {
    log(`Спряно: разходът за нощта е ${usd(spent)} при таван ${usd(budget)}.`);
    return { status: "over-budget", costUsd: 0 };
  }

  const layer = createModelLayer({
    models: config.models,
    providers: options.providers ?? defaultProviders({ anthropicApiKey: config.anthropicApiKey }),
  });
  const modelId = config.models.kolega.model;
  log(`KOLEGA отговаря на български на общ въпрос (модел ${modelId})`);
  log(`  Въпрос: ${QUESTION}`);

  let reply: Awaited<ReturnType<typeof runAgent>>;
  try {
    reply = await runAgent({
      model: layer.modelFor("kolega"),
      instructions: kolegaInstructions(DEFAULT_VOICE),
      messages: [{ role: "user", content: QUESTION }],
    });
  } catch (error) {
    log(`  НЕ МИНА: моделът не отговори: ${error instanceof Error ? error.message : error}`);
    return { status: "failed", costUsd: 0 };
  }

  const costUsd = costOf(modelId, reply.usage);
  await ledger.append({ at: now().toISOString(), usd: costUsd });
  const share = cyrillicShare(reply.text);
  const passed = share >= MIN_CYRILLIC_SHARE;

  log(`  Отговор: ${reply.text}`);
  log(`  Кирилица: ${Math.round(share * 100)}% от буквите (иска се поне 80%).`);
  log(
    `  Разход: ${usd(costUsd)} (${reply.usage.inputTokens} входни и ${reply.usage.outputTokens} изходни tokens). За нощта: ${usd(spent + costUsd)} от ${usd(budget)}.`,
  );
  log(passed ? "  МИНА" : "  НЕ МИНА: отговорът не е на български.");
  return { status: passed ? "passed" : "failed", costUsd };
}
