import type { HealthResponse } from "@kolega/shared";
import { Hono } from "hono";
import { buildRoutes } from "./builder/preview.ts";
import { chatRoutes } from "./chat/routes.ts";
import { type Db, pingDatabase } from "./db/client.ts";
import { debugRoutes } from "./debug/routes.ts";
import { documentRoutes } from "./documents/routes.ts";
import type { DocumentService } from "./documents/service.ts";
import { memoryRoutes } from "./memory/routes.ts";
import { DEFAULT_MODELS } from "./models/config.ts";
import { createModelLayer, defaultProviders, type ModelLayer } from "./models/layer.ts";
import { modelSettingsRoutes } from "./models/settings.ts";
import { trashRoutes } from "./modules/trash.ts";
import { versionRoutes } from "./modules/versions.ts";
import { buildPanel, type PanelBuilder } from "./panel/build.ts";
import { panelCatalogRoutes } from "./panel/catalog.ts";
import { moduleRoutes } from "./panel/routes.ts";
import { serveWeb } from "./web.ts";

export function createApp(deps: {
  db: Db;
  models?: ModelLayer;
  buildPanel?: PanelBuilder;
  now?: () => Date;
  webDir?: string;
  documents?: DocumentService;
  /** Адресът за дебъг на чата. Само за разработка: показва всичко на собственика. */
  debug?: boolean;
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

  const now = deps.now ?? (() => new Date());
  const panelBuilder = deps.buildPanel ?? buildPanel;
  app.route(
    "/api/chat",
    chatRoutes({
      db: deps.db,
      models,
      now,
      documents: deps.documents,
      buildPanel: panelBuilder,
      embedder: deps.documents?.embedder ?? null,
    }),
  );
  app.route("/api/builds", buildRoutes({ db: deps.db, now }));
  if (deps.debug) {
    app.route("/api/debug", debugRoutes({ db: deps.db }));
  }
  app.route("/api/memory", memoryRoutes({ db: deps.db }));
  app.route(
    "/api/modules",
    moduleRoutes({ db: deps.db, buildPanel: deps.buildPanel ?? buildPanel }),
  );
  app.route("/api/modules", versionRoutes({ db: deps.db }));
  app.route("/api/settings/models", modelSettingsRoutes({ db: deps.db, models }));
  app.route("/api/trash", trashRoutes({ db: deps.db, now, documents: deps.documents }));
  if (deps.documents) {
    app.route("/api/documents", documentRoutes(deps.documents));
  }

  app.route(
    "/api/panel-catalog",
    panelCatalogRoutes({ buildPanel: deps.buildPanel ?? buildPanel }),
  );

  // Последно: поднасянето на приложението хваща всички адреси извън `/api`.
  if (deps.webDir) {
    serveWeb(app, deps.webDir);
  }

  return app;
}
