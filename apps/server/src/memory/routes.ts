import type { MemoryResponse } from "@kolega/shared";
import { Hono } from "hono";
import type { Db } from "../db/client.ts";
import { LOCAL_OWNER } from "../db/owner.ts";
import { deleteFact, listMemory } from "./store.ts";

/** Паметта в настройките: потребителят вижда фактите и трие ненужните. */
export function memoryRoutes(deps: { db: Db }) {
  const app = new Hono();
  // Засега потребителят е един и няма вход.
  const ownerId = LOCAL_OWNER;

  app.get("/", async (c) => c.json((await listMemory(deps.db, ownerId)) satisfies MemoryResponse));

  app.delete("/:id{[0-9]+}", async (c) => {
    const deleted = await deleteFact(deps.db, ownerId, Number(c.req.param("id")));
    return deleted ? c.body(null, 204) : c.json({ error: "not-found" }, 404);
  });

  return app;
}
