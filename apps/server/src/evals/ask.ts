import type { ModelRole } from "@kolega/shared";
import type { AgentUsage } from "../chat/agent.ts";
import { addMessage } from "../chat/store.ts";
import { runTurn } from "../chat/turn.ts";
import type { Config, Env } from "../config.ts";
import { openDataEntry } from "../data/entry.ts";
import { migrateDatabase, openDatabase } from "../db/client.ts";
import { LOCAL_OWNER } from "../db/owner.ts";
import { createModelLayer, defaultProviders, type ModelProvider } from "../models/layer.ts";
import { ensureSampleModule, loadModuleSpec } from "../modules/store.ts";
import { type Ledger, spentTonight } from "./ledger.ts";
import { budgetFrom, costOf, type EvalResult, usd } from "./run.ts";

/** Въпрос към Треньора, за който му трябва графикът на Организатора. */
export const ASK_MESSAGE = "Треньор, кога имам свободно време да тренирам тази седмица?";

const ORGANIZER = `---
name: Организатор
description: Подрежда задачите и срещите ти.
recordTypes:
  - name: събитие
    fields:
      - { name: дата, type: date, required: true }
      - { name: от, type: text, required: true }
      - { name: до, type: text, required: true }
      - { name: заглавие, type: text, required: true }
---

# Предназначение

- Да знам кога съм зает и кога съм свободен.

# Инструкции

Пази срещите подредени по дата и час.
`;

/** Сряда, 2 декември 2026. Седмицата е от 30 ноември до 6 декември. */
const TODAY = new Date(2026, 11, 2, 8, 0);

/** Графикът: всеки ден е зает до вечерта, освен четвъртък. */
const EVENTS = [
  ["2026-12-02", "09:00", "21:00", "работа и родителска среща"],
  ["2026-12-03", "09:00", "13:00", "работа"],
  ["2026-12-04", "09:00", "21:00", "работа и рожден ден"],
  ["2026-12-05", "08:00", "22:00", "екскурзия"],
  ["2026-12-06", "08:00", "22:00", "екскурзия"],
] as const;

/**
 * `pnpm eval`: с истински модел проверява въпроса към колега (#65). Потребителят пита
 * Треньора за свободно време; Треньорът трябва да попита Организатора и да отговори сам.
 * Без ключ се пропуска. Спира, преди да вика модел, ако разходът за нощта е стигнал тавана.
 */
export async function runAskEval(options: {
  config: Config;
  env: Env;
  ledger: Ledger;
  log: (line: string) => void;
  /** Само за тестовете: доставчици на мястото на истинските. */
  providers?: Record<string, ModelProvider>;
}): Promise<EvalResult> {
  const { config, ledger, log } = options;
  const now = () => TODAY;

  if (!config.anthropicApiKey) {
    log("Пропуснато: няма ключ. Сложи KOLEGA_ANTHROPIC_API_KEY в .env, за да пуснеш pnpm eval.");
    return { status: "skipped", costUsd: 0 };
  }
  const budget = budgetFrom(options.env);
  const spent = spentTonight(await ledger.read(), new Date());
  if (spent >= budget) {
    log(`Спряно: разходът за нощта е ${usd(spent)} при таван ${usd(budget)}.`);
    return { status: "over-budget", costUsd: 0 };
  }

  const models = createModelLayer({
    models: config.models,
    providers: options.providers ?? defaultProviders({ anthropicApiKey: config.anthropicApiKey }),
  });
  log(`Треньорът пита Организатора (модел ${config.models.colleague.model})`);
  log(`  Съобщение: ${ASK_MESSAGE}`);

  let costUsd = 0;
  const onUsage = (role: ModelRole, usage: AgentUsage) => {
    costUsd += costOf(config.models[role].model, usage);
  };
  // Проверката е в своя база в паметта: не пипа данните на потребителя.
  const database = await openDatabase("pglite://memory");
  try {
    await migrateDatabase(database);
    await ensureSampleModule(database.db, LOCAL_OWNER);
    const { moduleId } = await loadModuleSpec(database.db, {
      ownerId: LOCAL_OWNER,
      markdown: ORGANIZER,
    });
    const entry = await openDataEntry(database.db, { ownerId: LOCAL_OWNER, moduleId });
    for (const [дата, от, до, заглавие] of EVENTS) {
      await entry.add({ type: "събитие", fields: { дата, от, до, заглавие } }, "user");
    }
    await addMessage(database.db, LOCAL_OWNER, "user", ASK_MESSAGE);

    const turn = await runTurn({ db: database.db, models, now }, LOCAL_OWNER, { onUsage });
    const reply = turn.messages.at(-1);
    const asked = (reply?.asks ?? []).some(
      (ask) => ask.from === "Треньор" && ask.to === "Организатор",
    );
    const passed = reply?.colleague?.name === "Треньор" && asked;

    log(`  Отговори: ${reply?.colleague?.name ?? "KOLEGA"}`);
    log(`  Въпроси: ${JSON.stringify(reply?.asks ?? [])}`);
    log(`  Отговор: ${reply?.text}`);
    log(
      passed
        ? "  МИНА"
        : "  НЕ МИНА: отговорът не е от Треньора или той не е попитал Организатора.",
    );
    return { status: passed ? "passed" : "failed", costUsd };
  } catch (error) {
    log(`  НЕ МИНА: моделът не отговори: ${error instanceof Error ? error.message : error}`);
    return { status: "failed", costUsd };
  } finally {
    await database.close();
    if (costUsd > 0) {
      await ledger.append({ at: new Date().toISOString(), usd: costUsd });
      log(`  Разход: ${usd(costUsd)}. За нощта: ${usd(spent + costUsd)} от ${usd(budget)}.`);
    }
  }
}
