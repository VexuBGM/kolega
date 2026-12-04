import { DOCUMENT_LIMITS, type DocumentUploadError } from "@kolega/shared";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { LOCAL_OWNER } from "../db/owner.ts";
import type { DocumentService } from "./service.ts";

/** Място в тялото на заявката за полетата на формата около файла. */
const FORM_OVERHEAD_BYTES = 64 * 1024;

/** `/api/documents`: качване, списък с кошчето, преглед, файл, триене и връщане. */
export function documentRoutes(service: DocumentService) {
  const app = new Hono();
  // Засега потребителят е един и няма вход.
  const ownerId = LOCAL_OWNER;

  // Твърде голямо тяло се отказва още докато идва: не се чете цялото в паметта.
  const uploadLimit = bodyLimit({
    maxSize: DOCUMENT_LIMITS.maxBytes + FORM_OVERHEAD_BYTES,
    onError: (c) => c.json({ error: "too-big" satisfies DocumentUploadError }, 413),
  });

  app.post("/", uploadLimit, async (c) => {
    const body = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
    const file = body.file;
    if (!(file instanceof File)) {
      return c.json({ error: "no-file" satisfies DocumentUploadError }, 400);
    }
    const colleagueId =
      typeof body.colleagueId === "string" && body.colleagueId !== "" ? body.colleagueId : null;
    const result = await service.upload(ownerId, {
      name: file.name,
      bytes: new Uint8Array(await file.arrayBuffer()),
      colleagueId,
      chat: typeof body.chat === "string" && body.chat !== "" ? body.chat : null,
      conversation:
        typeof body.conversation === "string" && /^\d+$/.test(body.conversation)
          ? Number(body.conversation)
          : null,
    });
    if (!result.ok) {
      return c.json({ error: result.error }, result.error === "too-big" ? 413 : 400);
    }
    return c.json(result.response, 201);
  });

  app.get("/", async (c) => {
    const listed = await service.list(ownerId, c.req.query("colleague") ?? "");
    return listed ? c.json(listed) : c.json({ error: "not-found" }, 404);
  });

  app.get("/processing", async (c) => {
    const conversation = c.req.query("razgovor");
    return c.json(
      await service.processing(
        ownerId,
        c.req.query("chat") || null,
        conversation && /^\d+$/.test(conversation) ? Number(conversation) : undefined,
      ),
    );
  });

  app.get("/:id", async (c) => {
    const found = await service.get(ownerId, c.req.param("id"));
    return found ? c.json(found) : c.json({ error: "not-found" }, 404);
  });

  app.get("/:id/file", async (c) => {
    const found = await service.file(ownerId, c.req.param("id"));
    if (!found) {
      return c.json({ error: "not-found" }, 404);
    }
    return c.body(new Uint8Array(found.bytes), 200, {
      "content-type": found.mime,
      "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(found.name)}`,
    });
  });

  app.delete("/:id", async (c) =>
    (await service.remove(ownerId, c.req.param("id")))
      ? c.body(null, 204)
      : c.json({ error: "not-found" }, 404),
  );

  app.post("/:id/restore", async (c) =>
    (await service.restore(ownerId, c.req.param("id")))
      ? c.body(null, 204)
      : c.json({ error: "not-found" }, 404),
  );

  return app;
}
