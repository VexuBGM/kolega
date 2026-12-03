import { mkdir } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";
import type { Config } from "./config.ts";
import { migrateDatabase, openDatabase } from "./db/client.ts";
import { LOCAL_OWNER } from "./db/owner.ts";
import { enableTraces } from "./debug/trace.ts";
import { embedderOf } from "./documents/embeddings.ts";
import {
  DOCLING_OCR_LANGUAGES,
  doclingExtractor,
  fakeExtractor,
  missingDoclingExtractor,
} from "./documents/extract.ts";
import { createDocumentService } from "./documents/service.ts";
import { createModelLayer, defaultProviders } from "./models/layer.ts";
import { ensureSampleModule } from "./modules/store.ts";
import { PURGE_INTERVAL_MS, purgeTrash } from "./modules/trash.ts";
import type { PanelBuilder } from "./panel/build.ts";
import { ensureSamplePanel } from "./panel/store.ts";

/** С този аргумент `pnpm dev` пуска сървъра с примерния модул. */
export const SAMPLE_FLAG = "--sample";

const DEFAULT_DOCUMENTS_DIR = ".data/documents";

export type RunningServer = {
  port: number;
  close(): Promise<void>;
};

/**
 * Отваря базата, пуска migrations и започва да слуша. Порт 0 значи произволен свободен порт.
 * Със `sampleModule` зарежда и примерния модул „Треньор“ с панела му, ако го няма
 * (така тръгва `pnpm dev`).
 */
export async function startServer(
  config: Config,
  options: { sampleModule?: boolean; buildPanel?: PanelBuilder } = {},
): Promise<RunningServer> {
  const database = await openDatabase(config.databaseUrl);
  await migrateDatabase(database);
  if (options.sampleModule) {
    const sample = await ensureSampleModule(database.db, LOCAL_OWNER);
    await ensureSamplePanel(database.db, { ownerId: LOCAL_OWNER, moduleId: sample.moduleId });
  }

  const models = createModelLayer({
    models: config.models,
    providers: defaultProviders({ anthropicApiKey: config.anthropicApiKey, local: config.local }),
  });
  // Без настройка документите са до вградената база, в папка .data.
  const documentsDir = config.documentsDir ?? DEFAULT_DOCUMENTS_DIR;
  await mkdir(documentsDir, { recursive: true });
  const documents = createDocumentService({
    db: database.db,
    models,
    dir: documentsDir,
    extractor:
      config.extractor === "fake"
        ? fakeExtractor
        : config.doclingUrl
          ? doclingExtractor({ url: config.doclingUrl, ocrLanguages: DOCLING_OCR_LANGUAGES })
          : missingDoclingExtractor,
    embedder: embedderOf(config.embeddings),
    now: () => new Date(),
  });
  await documents.resume();

  // Колегите с изтекъл срок в кошчето се трият при пускане и после на всеки час.
  const purge = () =>
    purgeTrash(database.db, new Date(), documents).catch((error) =>
      console.error("Кошчето не се изчисти:", error),
    );
  await purge();
  const purgeTimer = setInterval(purge, PURGE_INTERVAL_MS);
  purgeTimer.unref();

  if (config.debug) {
    enableTraces();
  }
  const app = createApp({
    db: database.db,
    models,
    debug: config.debug,
    buildPanel: options.buildPanel,
    webDir: config.webDir,
    documents,
  });
  const server = await new Promise<ReturnType<typeof serve>>((resolve) => {
    const started = serve({ fetch: app.fetch, port: config.port }, () => resolve(started));
  });

  return {
    port: (server.address() as AddressInfo).port,
    close: async () => {
      clearInterval(purgeTimer);
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        // Отворените потоци със събития иначе държат сървъра да не спре.
        if ("closeAllConnections" in server) {
          server.closeAllConnections();
        }
      });
      await documents.idle();
      await database.close();
    },
  };
}
