import { mkdir } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";
import type { Config } from "./config.ts";
import { migrateDatabase, openDatabase } from "./db/client.ts";
import { LOCAL_OWNER } from "./db/owner.ts";
import { createModelLayer, defaultProviders } from "./models/layer.ts";
import { ensureSampleModule } from "./modules/store.ts";
import { PURGE_INTERVAL_MS, purgeTrash } from "./modules/trash.ts";
import type { PanelBuilder } from "./panel/build.ts";
import { ensureSamplePanel } from "./panel/store.ts";

/** С този аргумент `pnpm dev` пуска сървъра с примерния модул. */
export const SAMPLE_FLAG = "--sample";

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

  // Колегите с изтекъл срок в кошчето се трият при пускане и после на всеки час.
  const purge = () =>
    purgeTrash(database.db, new Date()).catch((error) =>
      console.error("Кошчето не се изчисти:", error),
    );
  await purge();
  const purgeTimer = setInterval(purge, PURGE_INTERVAL_MS);
  purgeTimer.unref();

  const models = createModelLayer({
    models: config.models,
    providers: defaultProviders({ anthropicApiKey: config.anthropicApiKey, local: config.local }),
  });
  if (config.documentsDir) {
    await mkdir(config.documentsDir, { recursive: true });
  }
  const app = createApp({
    db: database.db,
    models,
    buildPanel: options.buildPanel,
    webDir: config.webDir,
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
      await database.close();
    },
  };
}
