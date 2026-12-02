import type { ChatHistoryResponse, ChatMessage, ChatStreamEvent } from "@kolega/shared";
import type { Context } from "hono";
import { Hono } from "hono";
import { stream } from "hono/streaming";
import { z } from "zod";
import { LOCAL_OWNER } from "../db/owner.ts";
import type { DocumentService } from "../documents/service.ts";
import { ToolCallError } from "./agent.ts";
import { addMessage, listMessages, openChat } from "./store.ts";
import { runTurn, type TurnDeps } from "./turn.ts";

const sendRequest = z.object({ text: z.string().trim().min(1) });

export function chatRoutes(deps: TurnDeps & { documents?: DocumentService }) {
  const app = new Hono();
  // Засега потребителят е един и няма вход.
  const ownerId = LOCAL_OWNER;

  /**
   * Отговорът на KOLEGA или на колега като поток от събития, по едно на ред. Отговорът се
   * записва чак когато е цял; при грешка от модела записаното дотук остава и може да се опита пак.
   */
  function streamReply(c: Context, saved: ChatMessage | undefined, answered?: ChatMessage | null) {
    c.header("content-type", "application/x-ndjson; charset=utf-8");
    c.header("cache-control", "no-cache");
    return stream(c, async (out) => {
      // Ако браузърът се е откачил, писането пада тихо, а отговорът пак се записва.
      const emit = (event: ChatStreamEvent) =>
        out.write(`${JSON.stringify(event)}\n`).then(
          () => {},
          () => {},
        );

      if (saved) {
        await emit({ type: "user-message", message: saved });
      }
      if (answered) {
        // Отговор на въпрос за документ: отговаря колегата без модел.
        await emit({ type: "done", message: answered });
        return;
      }
      try {
        await runTurn(deps, ownerId, { emit });
      } catch (error) {
        // Причината остава тук: към браузъра не тръгва текст от доставчика на модела.
        console.error("Чатът не успя да отговори:", error);
        await emit(
          error instanceof ToolCallError
            ? { type: "error", reason: "tool-calls" }
            : { type: "error" },
        );
      }
    });
  }

  app.get("/", async (c) => {
    const messages = await openChat(deps.db, ownerId);
    return c.json({ messages } satisfies ChatHistoryResponse);
  });

  app.post("/messages", async (c) => {
    const body = sendRequest.safeParse(await c.req.json().catch(() => undefined));
    if (!body.success) {
      return c.json({ error: "invalid-message" }, 400);
    }
    const saved = await addMessage(deps.db, ownerId, "user", body.data.text);
    const answered = await deps.documents?.answer(ownerId, body.data.text);
    return streamReply(c, saved, answered);
  });

  /** Нов опит за отговор на последното съобщение, останало без отговор. */
  app.post("/retry", async (c) => {
    const history = await listMessages(deps.db, ownerId);
    if (history.at(-1)?.role !== "user") {
      return c.json({ error: "nothing-to-retry" }, 409);
    }
    return streamReply(c, undefined);
  });

  return app;
}
