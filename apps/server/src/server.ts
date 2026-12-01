import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";
import type { Config } from "./config.ts";
import { migrateDatabase, openDatabase } from "./db/client.ts";
import { createModelLayer, defaultProviders } from "./models/layer.ts";

export type RunningServer = {
  port: number;
  close(): Promise<void>;
};

/** Отваря базата, пуска migrations и започва да слуша. Порт 0 значи произволен свободен порт. */
export async function startServer(config: Config): Promise<RunningServer> {
  const database = await openDatabase(config.databaseUrl);
  await migrateDatabase(database);

  const models = createModelLayer({
    models: config.models,
    providers: defaultProviders({ anthropicApiKey: config.anthropicApiKey }),
  });
  const app = createApp({ db: database.db, models });
  const server = await new Promise<ReturnType<typeof serve>>((resolve) => {
    const started = serve({ fetch: app.fetch, port: config.port }, () => resolve(started));
  });

  return {
    port: (server.address() as AddressInfo).port,
    close: async () => {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
      await database.close();
    },
  };
}
