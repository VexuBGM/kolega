import type { HealthResponse } from "@kolega/shared";
import { Hono } from "hono";
import { chatRoutes } from "./chat/routes.ts";
import { type Db, pingDatabase } from "./db/client.ts";
import { documentRoutes } from "./documents/routes.ts";
import type { DocumentService } from "./documents/service.ts";
import { DEFAULT_MODELS } from "./models/config.ts";
import { createModelLayer, defaultProviders, type ModelLayer } from "./models/layer.ts";
import { serveWeb } from "./web.ts";

export function createApp(deps: {
  db: Db;
  models?: ModelLayer;
  now?: () => Date;
  webDir?: string;
  documents?: DocumentService;
}) {
  const app = new Hono();
  // Без подаден слой моделите са началните и без ключ: чатът отговаря с грешка, не пада.
  const models =
    deps.models ??
    createModelLayer({
      models: DEFAULT_MODELS,
      providers: defaultProviders({ anthropicApiKey: undefined }),
    });

  app.get("/api/health", async (c) => {
    try {
      await pingDatabase(deps.db);
    } catch {
      return c.json({ server: "ok", database: "error" } satisfies HealthResponse, 503);
    }
    return c.json({ server: "ok", database: "ok" } satisfies HealthResponse);
  });

  app.route(
    "/api/chat",
    chatRoutes({
      db: deps.db,
      models,
      now: deps.now ?? (() => new Date()),
      documents: deps.documents,
    }),
  );
  if (deps.documents) {
    app.route("/api/documents", documentRoutes(deps.documents));
  }

  if (deps.webDir) {
    serveWeb(app, deps.webDir);
  }

  return app;
}
