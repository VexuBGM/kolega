import type { ModelRole } from "@kolega/shared";
import { checkSpec, openBuild } from "../builder/builder.ts";
import type { AgentUsage } from "../chat/agent.ts";
import { addMessage } from "../chat/store.ts";
import { runTurn } from "../chat/turn.ts";
import type { Config, Env } from "../config.ts";
import { migrateDatabase, openDatabase } from "../db/client.ts";
import { LOCAL_OWNER } from "../db/owner.ts";
import { t } from "../i18n/bg.ts";
import { createModelLayer, defaultProviders, type ModelProvider } from "../models/layer.ts";
import type { PanelBuilder } from "../panel/build.ts";
import { type Ledger, spentTonight } from "./ledger.ts";
import { budgetFrom, costOf, type EvalResult, usd } from "./run.ts";

/** Разговорът: заявка, изрично „да“ и „ти реши“ на въпроса колко подробно да пита строителят. */
export const BUILDER_MESSAGES = ["искам колега за разходите ми", "да", "Ти реши"] as const;

/** След резюмето панелът се строи веднага. Тук се мери спецификацията, а панелът е в `panel.ts`. */
const buildPanel: PanelBuilder = async () => ({ ok: true, html: "<!doctype html>" });

/**
 * `pnpm eval`: с истински модел от заявка до валидна спецификация с „ти реши“ (#62).
 * Минава, когато след „Ти реши“ строителят покаже резюме с бутоните, без да пита,
 * а черновата минава проверката със Zod. Без ключ се пропуска.
 */
export async function runBuilderEval(options: {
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
  log(`Строителят прави колега с „ти реши“ (модел ${config.models.builder.model})`);

  let costUsd = 0;
  const onUsage = (role: ModelRole, usage: AgentUsage) => {
    costUsd += costOf(config.models[role].model, usage);
  };
  // Проверката е в своя база в паметта: не пипа данните на потребителя.
  const database = await openDatabase("pglite://memory");
  try {
    await migrateDatabase(database);
    let reply: string | undefined;
    let choices: string[] | undefined;
    for (const text of BUILDER_MESSAGES) {
      await addMessage(database.db, LOCAL_OWNER, "user", text);
      const turn = await runTurn({ db: database.db, models, now, buildPanel }, LOCAL_OWNER, {
        onUsage,
      });
      const last = turn.messages.at(-1);
      reply = last?.text;
      choices = last?.choices;
      log(`  Потребител: ${text}`);
      log(`  ${last?.colleague?.name ?? "KOLEGA"}: ${reply}`);
    }

    const build = await openBuild(database.db, LOCAL_OWNER);
    const problem = build ? checkSpec(build.spec, []) : "няма строене";
    // Резюмето идва с прегледа на панела. Ако панелът не се е събрал, първият бутон е друг.
    const summary = choices?.includes(t.builder.fix) === true;
    const passed = summary && problem === undefined;
    log(`  Спецификация: ${JSON.stringify(build?.spec ?? null)}`);
    log(
      passed
        ? "  МИНА"
        : `  НЕ МИНА: ${summary ? `спецификацията е невалидна: ${problem}` : "накрая няма резюме с бутони."}`,
    );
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
