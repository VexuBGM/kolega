import {
  type ModuleDetails,
  type ModulesResponse,
  type PanelStatus,
  RECORDS_CHANGED_EVENT,
} from "@kolega/shared";
import { type Context, Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { onRecordChange } from "../data/events.ts";
import type { Db } from "../db/client.ts";
import { LOCAL_OWNER } from "../db/owner.ts";
import { SpecError } from "../modules/spec.ts";
import { loadModuleSpec } from "../modules/store.ts";
import { cspOf, type PanelBuilder } from "./build.ts";
import { findModule, listModules, type OpenedPanel, openPanel, setPanelSource } from "./store.ts";
import { createPanelLimiter, type PanelLimiter } from "./limits.ts";
import { callPanelTool } from "./tools.ts";

const loadRequest = z.strictObject({
  markdown: z.string().min(1),
  panelSource: z.string().min(1).optional(),
});

/**
 * Събраният панел като отговор. CSP върви и като header, с `sandbox`: така кодът е в
 * изолирана среда без мрежа дори ако адресът се отвори направо в браузъра.
 * Същото важи за панела на колега и за прегледа на панела при строенето (#63).
 */
export function panelHtmlResponse(c: Context, html: string) {
  c.header(
    "Content-Security-Policy",
    `sandbox allow-scripts; ${cspOf(html) ?? "default-src 'none'"}; frame-ancestors 'self'`,
  );
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Cache-Control", "no-cache");
  return c.html(html);
}

function toStatus(panel: OpenedPanel): PanelStatus {
  return panel.status === "ready" ? { status: "ready", key: panel.key } : panel;
}

/**
 * Колегите и техните панели: списъкът, събраният панел, общият вход за действията
 * на панела и известията за промени по записите.
 */
export function moduleRoutes(deps: { db: Db; buildPanel: PanelBuilder; limiter?: PanelLimiter }) {
  const limiter = deps.limiter ?? createPanelLimiter();
  const app = new Hono();
  // Засега потребителят е един и няма вход.
  const ownerId = LOCAL_OWNER;
  const scopeOf = (moduleId: string) => ({ ownerId, moduleId });

  app.get("/", async (c) => {
    return c.json({ modules: await listModules(deps.db, ownerId) } satisfies ModulesResponse);
  });

  /** Зарежда колега от готова спецификация, по желание с код на панела. */
  app.post("/", async (c) => {
    const body = loadRequest.safeParse(await c.req.json().catch(() => undefined));
    if (!body.success) {
      return c.json({ error: "Искането е с грешна форма." }, 400);
    }
    try {
      const loaded = await loadModuleSpec(deps.db, { ownerId, markdown: body.data.markdown });
      const scope = scopeOf(loaded.moduleId);
      if (body.data.panelSource !== undefined) {
        await setPanelSource(deps.db, scope, body.data.panelSource);
      }
      return c.json(await findModule(deps.db, scope), 201);
    } catch (error) {
      if (error instanceof SpecError) {
        return c.json({ error: error.message }, 422);
      }
      throw error;
    }
  });

  /** Колегата и състоянието на панела му. Ако панелът още не е събран, събира го. */
  app.get("/:moduleId", async (c) => {
    const scope = scopeOf(c.req.param("moduleId"));
    const [summary, panel] = await Promise.all([
      findModule(deps.db, scope),
      openPanel(deps.db, scope, deps.buildPanel),
    ]);
    if (!summary || !panel) {
      return c.json({ error: "Няма такъв колега." }, 404);
    }
    return c.json({ ...summary, panel: toStatus(panel) } satisfies ModuleDetails);
  });

  /**
   * Събраният панел като един HTML. CSP върви и като header, с `sandbox`: така кодът
   * е в изолирана среда без мрежа дори ако адресът се отвори направо в браузъра.
   */
  app.get("/:moduleId/panel", async (c) => {
    const panel = await openPanel(deps.db, scopeOf(c.req.param("moduleId")), deps.buildPanel);
    if (!panel || panel.status === "none") {
      return c.text("Този колега няма панел.", 404);
    }
    if (panel.status === "error") {
      return c.text(panel.message, 422);
    }
    return panelHtmlResponse(c, panel.html);
  });

  app.post("/:moduleId/panel/tools", async (c) => {
    const body: unknown = await c.req.json().catch(() => undefined);
    const reply = await callPanelTool(deps.db, scopeOf(c.req.param("moduleId")), body, limiter);
    return c.json(reply.body, reply.status);
  });

  /** Поток от събития: по едно при всеки нов, променен или изтрит запис на този колега. */
  app.get("/:moduleId/events", async (c) => {
    const scope = scopeOf(c.req.param("moduleId"));
    if (!(await findModule(deps.db, scope))) {
      return c.json({ error: "Няма такъв колега." }, 404);
    }
    return streamSSE(c, async (stream) => {
      const closed = new Promise<void>((resolve) => stream.onAbort(resolve));
      const stop = onRecordChange((event) => {
        if (event.ownerId === scope.ownerId && event.moduleId === scope.moduleId) {
          // Ако браузърът се е откачил, писането пада тихо.
          stream.writeSSE({ event: RECORDS_CHANGED_EVENT, data: "{}" }).catch(() => {});
        }
      });
      try {
        // Казва на приложението, че вече слуша: промените оттук нататък пристигат.
        await stream.writeSSE({ event: "ready", data: "{}" });
        await closed;
      } finally {
        stop();
      }
    });
  });

  return app;
}
