import { and, desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import type { Db } from "../db/client.ts";
import { LOCAL_OWNER } from "../db/owner.ts";
import { builds, chatMessages, modules, moduleVersions } from "../db/schema.ts";
import { listTraces } from "./trace.ts";

const DEFAULT_MESSAGES = 100;
const DEFAULT_BUILDS = 5;
const DEFAULT_TRACES = 10;

function count(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

/**
 * Адресът за дебъг (`KOLEGA_DEBUG=1`): всичко, което трябва, за да се разбере един разговор,
 * наведнъж. Последните съобщения от всички чатове, последните строежи с черновите им,
 * колегите с текущата им спецификация и код на панела, и следата на агентите.
 * Само за разработка: няма го, ако дебъгът не е включен.
 */
export function debugRoutes(deps: { db: Db }) {
  const app = new Hono();
  const ownerId = LOCAL_OWNER;

  app.get("/chat", async (c) => {
    const messages = await deps.db
      .select()
      .from(chatMessages)
      .where(eq(chatMessages.ownerId, ownerId))
      .orderBy(desc(chatMessages.id))
      .limit(count(c.req.query("messages"), DEFAULT_MESSAGES));
    const lastBuilds = await deps.db
      .select()
      .from(builds)
      .where(eq(builds.ownerId, ownerId))
      .orderBy(desc(builds.id))
      .limit(count(c.req.query("builds"), DEFAULT_BUILDS));
    const colleagues = await deps.db
      .select({
        id: modules.id,
        name: modules.name,
        version: modules.currentVersion,
        deletedAt: modules.deletedAt,
        specMarkdown: moduleVersions.specMarkdown,
        panelSource: moduleVersions.panelSource,
        panelBuildError: moduleVersions.panelBuildError,
      })
      .from(modules)
      .innerJoin(
        moduleVersions,
        and(
          eq(moduleVersions.moduleId, modules.id),
          eq(moduleVersions.version, modules.currentVersion),
        ),
      )
      .where(eq(modules.ownerId, ownerId));
    return c.json({
      messages: messages.reverse(),
      // Събраният HTML е голям и не казва нищо повече от кода.
      builds: lastBuilds.reverse().map(({ panelHtml, ...build }) => ({
        ...build,
        panelBuilt: panelHtml !== null,
      })),
      colleagues,
      traces: listTraces(count(c.req.query("traces"), DEFAULT_TRACES)),
    });
  });

  return app;
}
