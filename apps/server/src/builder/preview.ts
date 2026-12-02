import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import { openDataEntry } from "../data/entry.ts";
import { type Database, type Db, migrateDatabase, openDatabase } from "../db/client.ts";
import { LOCAL_OWNER } from "../db/owner.ts";
import { builds } from "../db/schema.ts";
import { type ModuleSpec, parseModuleSpec, renderModuleSpec } from "../modules/spec.ts";
import { loadModuleSpec } from "../modules/store.ts";
import { panelHtmlResponse } from "../panel/routes.ts";
import { callPanelTool, type PanelToolReply } from "../panel/tools.ts";

/**
 * Прегледът на панела при строенето (#63): събраната чернова и примерни данни.
 * Колегата още го няма, затова данните са в отделна база в паметта, само за прегледа:
 * минават през същия вход за данните и същата проверка като истинските записи.
 */

/** Колко примерни записа от всеки тип. */
const SAMPLES_PER_TYPE = 6;

const pad = (value: number) => String(value).padStart(2, "0");
const isoDate = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** Примерни записи по типовете записи от спецификацията: дати назад от днес, числа и избори. */
export function sampleRecords(
  spec: ModuleSpec,
  today: Date,
): { type: string; fields: Record<string, unknown> }[] {
  return spec.recordTypes.flatMap((type) =>
    Array.from({ length: SAMPLES_PER_TYPE }, (_, index) => {
      const fields: Record<string, unknown> = {};
      for (const field of type.fields) {
        if (field.type === "date") {
          const day = new Date(today);
          day.setDate(today.getDate() - index * 3);
          fields[field.name] = isoDate(day);
        } else if (field.type === "number") {
          fields[field.name] = 5 + ((index * 7) % 20);
        } else if (field.type === "boolean") {
          fields[field.name] = index % 2 === 0;
        } else if (field.type === "choice") {
          const options = field.options ?? [];
          if (options.length > 0) {
            fields[field.name] = options[index % options.length];
          }
        } else {
          fields[field.name] = `${field.name} ${index + 1}`;
        }
      }
      return { type: type.name, fields };
    }),
  );
}

type Preview = {
  database: Database;
  scope: { ownerId: string; moduleId: string };
};

/**
 * Базата на прегледа. Пази се само последният преглед: друго строене или нова
 * спецификация значи нова база с наново подредени примерни данни, а старата се затваря.
 */
let current: { buildId: number; markdown: string; preview: Promise<Preview> } | undefined;

function openPreview(buildId: number, markdown: string, now: Date): Promise<Preview> {
  if (current?.buildId === buildId && current.markdown === markdown) {
    return current.preview;
  }
  const previous = current?.preview;
  const preview = (async () => {
    await previous?.then((old) => old.database.close()).catch(() => {});
    const database = await openDatabase("pglite://memory");
    await migrateDatabase(database);
    const loaded = await loadModuleSpec(database.db, { ownerId: LOCAL_OWNER, markdown });
    const scope = { ownerId: LOCAL_OWNER, moduleId: loaded.moduleId };
    const entry = await openDataEntry(database.db, scope);
    for (const record of sampleRecords(parseModuleSpec(markdown), now)) {
      await entry.add(record, "panel");
    }
    return { database, scope };
  })();
  current = { buildId, markdown, preview };
  return preview;
}

/** Действие от панела в прегледа: върху примерните данни, никога върху истинските. */
export async function callPreviewTool(
  buildId: number,
  markdown: string,
  now: Date,
  body: unknown,
): Promise<PanelToolReply> {
  const preview = await openPreview(buildId, markdown, now);
  return callPanelTool(preview.database.db, preview.scope, body);
}

/** Прегледът на панела от строенето: събраната чернова и общият вход с примерните данни. */
export function buildRoutes(deps: { db: Db; now: () => Date }) {
  const app = new Hono();
  // Засега потребителят е един и няма вход.
  const ownerId = LOCAL_OWNER;

  async function findBuild(id: string) {
    const buildId = Number(id);
    if (!Number.isSafeInteger(buildId)) {
      return undefined;
    }
    const [row] = await deps.db
      .select()
      .from(builds)
      .where(and(eq(builds.id, buildId), eq(builds.ownerId, ownerId)));
    return row;
  }

  app.get("/:buildId/panel", async (c) => {
    const build = await findBuild(c.req.param("buildId"));
    if (!build?.panelHtml) {
      return c.text("Няма преглед на панела.", 404);
    }
    return panelHtmlResponse(c, build.panelHtml);
  });

  app.post("/:buildId/panel/tools", async (c) => {
    const build = await findBuild(c.req.param("buildId"));
    if (!build?.panelHtml) {
      return c.json({ error: "Няма преглед на панела." }, 404);
    }
    const body: unknown = await c.req.json().catch(() => undefined);
    const reply = await callPreviewTool(build.id, renderModuleSpec(build.spec), deps.now(), body);
    return c.json(reply.body, reply.status);
  });

  return app;
}
