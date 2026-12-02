import { mkdir, readFile, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import type { ModelRole } from "@kolega/shared";
import { build as bundle } from "esbuild";
import { Hono } from "hono";
import { createApp } from "../app.ts";
import { openBuild } from "../builder/builder.ts";
import type { AgentUsage } from "../chat/agent.ts";
import { addMessage } from "../chat/store.ts";
import { runTurn } from "../chat/turn.ts";
import type { Config, Env } from "../config.ts";
import { migrateDatabase, openDatabase } from "../db/client.ts";
import { LOCAL_OWNER } from "../db/owner.ts";
import { t } from "../i18n/bg.ts";
import { createModelLayer, defaultProviders, type ModelProvider } from "../models/layer.ts";
import { type Ledger, spentTonight } from "./ledger.ts";
import { budgetFrom, costOf, type EvalResult, usd } from "./run.ts";

/** Трите заявки за колега: тренировки, разходи и график. */
export const PANEL_REQUESTS = [
  { label: "trenyor", request: "искам колега за тренировките ми" },
  { label: "finansi", request: "искам колега за разходите ми" },
  { label: "organizator", request: "искам колега, който да ми подрежда графика" },
] as const;

/** Заявка, изрично „да“, „ти реши“ и „Изглежда добре“ на резюмето: стига се до прегледа. */
const messagesFor = (request: string) => [request, "да", "Ти реши", t.builder.accept];

/** Къде остават кодът и снимките на прегледите. */
const OUT_DIR = ".data/eval-panels";

const webPanelDir = fileURLToPath(new URL("../../../web/src/features/panel/", import.meta.url));
const tokensCss = fileURLToPath(new URL("../../../web/src/styles/tokens.css", import.meta.url));

/** Страната на приложението за прегледа: същият `connectPanelHost` като в чата. */
async function hostScript(): Promise<string> {
  const result = await bundle({
    stdin: {
      contents: `
        import { connectPanelHost } from "./host.ts";
        import { readPanelContext } from "./tokens.ts";
        const frame = document.querySelector("iframe");
        const id = frame.dataset.build;
        connectPanelHost({
          target: frame.contentWindow,
          moduleId: id,
          context: readPanelContext(),
          callTool: async (_module, name, args) => {
            const response = await fetch("/api/builds/" + id + "/panel/tools", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ name, arguments: args }),
            });
            return response.json();
          },
        });
      `,
      resolveDir: webPanelDir,
      loader: "ts",
    },
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    logLevel: "silent",
  });
  return result.outputFiles[0]?.text ?? "";
}

/**
 * Показва прегледа в Chromium, както го показва чатът, и връща грешките от конзолата.
 * Снимките са на 390 px и на 1280 px.
 */
async function showPreview(
  app: Hono,
  buildId: number,
  label: string,
): Promise<{ errors: string[]; text: string }> {
  const harness = new Hono();
  const [script, css] = await Promise.all([hostScript(), readFile(tokensCss, "utf8")]);
  harness.get("/harness", (c) =>
    c.html(
      `<!doctype html><html lang="bg"><head><meta charset="utf-8"><style>${css}
       html,body{margin:0;background:var(--background)} iframe{display:block;width:100%;height:100vh;border:0}</style></head>
       <body><iframe sandbox="allow-scripts" data-build="${buildId}" src="/api/builds/${buildId}/panel"></iframe>
       <script>${script}</script></body></html>`,
    ),
  );
  harness.route("/", app);
  const server = await new Promise<ReturnType<typeof serve>>((resolve) => {
    const started = serve({ fetch: harness.fetch, port: 0 }, () => resolve(started));
  });
  const port = (server.address() as AddressInfo).port;
  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch();
  const errors: string[] = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.on("console", (message) => {
      if (message.type() === "error") {
        errors.push(message.text());
      }
    });
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://localhost:${port}/harness`);
    const frame = page.frameLocator("iframe");
    await frame.locator("main").first().waitFor({ timeout: 30_000 });
    // Записите идват през общия вход: изчаква ги, преди да снима.
    await page.waitForTimeout(2_000);
    const text = (await frame.locator("body").textContent()) ?? "";
    await page.screenshot({ path: `${OUT_DIR}/${label}-1280.png`, fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(1_000);
    await page.screenshot({ path: `${OUT_DIR}/${label}-390.png`, fullPage: true });
    return { errors, text };
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error));
    return { errors, text: "" };
  } finally {
    await browser.close();
    server.close();
  }
}

/**
 * `pnpm eval`: с истински модел за три заявки за колега (тренировки, разходи, график)
 * от резюмето до преглед на панела (#63). Минава, когато за всяка заявка панелът се
 * събере и покаже примерните данни в браузър без грешка в конзолата. Кодът и снимките
 * остават в `.data/eval-panels`. Без ключ се пропуска.
 */
export async function runPanelEval(options: {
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
  log(`Строителят пише панела за 3 колеги (модел за код ${config.models.codegen.model})`);
  await mkdir(OUT_DIR, { recursive: true });

  let costUsd = 0;
  const onUsage = (role: ModelRole, usage: AgentUsage) => {
    costUsd += costOf(config.models[role].model, usage);
  };
  let passed = 0;
  try {
    for (const { label, request } of PANEL_REQUESTS) {
      // Всяка заявка е в своя база в паметта: не пипа данните на потребителя.
      const database = await openDatabase("pglite://memory");
      try {
        await migrateDatabase(database);
        log(`  ${label}:`);
        let last: Awaited<ReturnType<typeof runTurn>>["messages"][number] | undefined;
        for (const text of messagesFor(request)) {
          await addMessage(database.db, LOCAL_OWNER, "user", text);
          const turn = await runTurn({ db: database.db, models, now }, LOCAL_OWNER, { onUsage });
          last = turn.messages.at(-1);
          log(`    Потребител: ${text}`);
          log(`    ${last?.colleague?.name ?? "KOLEGA"}: ${last?.text.split("\n")[0]}`);
        }
        const build = await openBuild(database.db, LOCAL_OWNER);
        if (build?.panelSource) {
          await writeFile(`${OUT_DIR}/${label}.panel.tsx`, build.panelSource);
        }
        if (!last?.panelPreview || !build) {
          log("    НЕ МИНА: накрая няма преглед на панела.");
          continue;
        }
        const app = createApp({ db: database.db, models, now });
        const shown = await showPreview(app, build.id, label);
        log(`    Панел: ${shown.text.replace(/\s+/g, " ").slice(0, 160)}`);
        if (shown.errors.length > 0 || shown.text.trim() === "") {
          log(`    НЕ МИНА: ${shown.errors.join(" | ") || "панелът е празен"}`);
          continue;
        }
        log("    МИНА");
        passed += 1;
      } finally {
        await database.close();
      }
    }
    log(`  ${passed} от ${PANEL_REQUESTS.length} панела минават.`);
    return { status: passed === PANEL_REQUESTS.length ? "passed" : "failed", costUsd };
  } catch (error) {
    log(`  НЕ МИНА: моделът не отговори: ${error instanceof Error ? error.message : error}`);
    return { status: "failed", costUsd };
  } finally {
    if (costUsd > 0) {
      await ledger.append({ at: now().toISOString(), usd: costUsd });
      log(`  Разход: ${usd(costUsd)}. За нощта: ${usd(spent + costUsd)} от ${usd(budget)}.`);
    }
  }
}
