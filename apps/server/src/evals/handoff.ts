import type { ModelRole } from "@kolega/shared";
import type { AgentUsage } from "../chat/agent.ts";
import { addMessage } from "../chat/store.ts";
import { runTurn } from "../chat/turn.ts";
import type { Config, Env } from "../config.ts";
import { migrateDatabase, openDatabase } from "../db/client.ts";
import { LOCAL_OWNER } from "../db/owner.ts";
import { records } from "../db/schema.ts";
import { createModelLayer, defaultProviders, type ModelProvider } from "../models/layer.ts";
import { ensureSampleModule } from "../modules/store.ts";
import { type Ledger, spentTonight } from "./ledger.ts";
import { budgetFrom, costOf, type EvalResult, usd } from "./run.ts";

/** Съобщение за тренировка: работа за Треньора, не за KOLEGA. */
export const HANDOFF_MESSAGE = "днес бягах 5 км за 30 минути";
const COLLEAGUE = "Треньор";

/**
 * `pnpm eval`: с истински модел проверява предаването. В празна база с примерния колега
 * „Треньор“ потребителят пише за тренировка и отговорът трябва да е от Треньора.
 * Без ключ се пропуска. Спира, преди да вика модел, ако разходът за нощта е стигнал тавана.
 */
export async function runHandoffEval(options: {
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

  const models = createModelLayer({
    models: config.models,
    providers: options.providers ?? defaultProviders({ anthropicApiKey: config.anthropicApiKey }),
  });
  log(`KOLEGA предава на колегата „${COLLEAGUE}“ (модел ${config.models.kolega.model})`);
  log(`  Съобщение: ${HANDOFF_MESSAGE}`);

  let costUsd = 0;
  const onUsage = (role: ModelRole, usage: AgentUsage) => {
    costUsd += costOf(config.models[role].model, usage);
  };
  // Проверката е в своя база в паметта: не пипа данните на потребителя.
  const database = await openDatabase("pglite://memory");
  try {
    await migrateDatabase(database);
    await ensureSampleModule(database.db, LOCAL_OWNER);
    await addMessage(database.db, LOCAL_OWNER, "user", HANDOFF_MESSAGE);

    const turn = await runTurn({ db: database.db, models, now }, LOCAL_OWNER, { onUsage });
    const reply = turn.messages.at(-1);
    const saved = await database.db.select({ fields: records.fields }).from(records);
    const passed = reply?.colleague?.name === COLLEAGUE;

    log(`  Отговори: ${reply?.colleague?.name ?? "KOLEGA"}`);
    log(`  Отговор: ${reply?.text}`);
    log(`  Записи в базата: ${JSON.stringify(saved.map((row) => row.fields))}`);
    log(passed ? "  МИНА" : `  НЕ МИНА: отговорът не е от колегата „${COLLEAGUE}“.`);
    return { status: passed ? "passed" : "failed", costUsd };
  } catch (error) {
    log(`  НЕ МИНА: моделът не отговори: ${error instanceof Error ? error.message : error}`);
    return { status: "failed", costUsd };
  } finally {
    await database.close();
    if (costUsd > 0) {
      await ledger.append({ at: now().toISOString(), usd: costUsd });
      log(`  Разход: ${usd(costUsd)}. За нощта: ${usd(spent + costUsd)} от ${usd(budget)}.`);
    }
  }
}
