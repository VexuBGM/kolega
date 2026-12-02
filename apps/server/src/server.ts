import { mkdir } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";
import type { Config } from "./config.ts";
import { migrateDatabase, openDatabase } from "./db/client.ts";
import { LOCAL_OWNER } from "./db/owner.ts";
import { doclingExtractor, fakeExtractor, missingDoclingExtractor } from "./documents/extract.ts";
import { createDocumentService } from "./documents/service.ts";
import { createModelLayer, defaultProviders } from "./models/layer.ts";
import { ensureSampleModule } from "./modules/store.ts";

/** С този аргумент `pnpm dev` пуска сървъра с примерния модул. */
export const SAMPLE_FLAG = "--sample";

const DEFAULT_DOCUMENTS_DIR = ".data/documents";
/** Езиците за OCR на сканирани документи: български, после английски. */
const OCR_LANGUAGES = ["bg", "en"];

export type RunningServer = {
  port: number;
  close(): Promise<void>;
};

/**
 * Отваря базата, пуска migrations и започва да слуша. Порт 0 значи произволен свободен порт.
 * Със `sampleModule` зарежда и примерния модул „Треньор“, ако го няма (така тръгва `pnpm dev`).
 */
export async function startServer(
  config: Config,
  options: { sampleModule?: boolean } = {},
): Promise<RunningServer> {
  const database = await openDatabase(config.databaseUrl);
  await migrateDatabase(database);
  if (options.sampleModule) {
    await ensureSampleModule(database.db, LOCAL_OWNER);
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
          ? doclingExtractor({ url: config.doclingUrl, ocrLanguages: OCR_LANGUAGES })
          : missingDoclingExtractor,
    now: () => new Date(),
  });
  await documents.resume();
  const app = createApp({ db: database.db, models, webDir: config.webDir, documents });
  const server = await new Promise<ReturnType<typeof serve>>((resolve) => {
    const started = serve({ fetch: app.fetch, port: config.port }, () => resolve(started));
  });

  return {
    port: (server.address() as AddressInfo).port,
    close: async () => {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
      await documents.idle();
      await database.close();
    },
  };
}
