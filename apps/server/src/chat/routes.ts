import type { ChatHistoryResponse, ChatMessage, ChatStreamEvent } from "@kolega/shared";
import type { ModelMessage } from "ai";
import type { Context } from "hono";
import { Hono } from "hono";
import { stream } from "hono/streaming";
import { z } from "zod";
import type { Db } from "../db/client.ts";
import { LOCAL_OWNER } from "../db/owner.ts";
import type { ModelLayer } from "../models/layer.ts";
import { runAgent, ToolCallError } from "./agent.ts";
import { kolegaInstructions, loadVoice } from "./kolega.ts";
import { addMessage, listMessages, openChat } from "./store.ts";

const sendRequest = z.object({ text: z.string().trim().min(1) });

/**
 * Разговорът във вида, в който го чете моделът. Представянето в началото се пропуска:
 * то е в инструкциите, а разговорът за модела започва със съобщение на потребителя.
 */
function toModelMessages(history: ChatMessage[]): ModelMessage[] {
  const firstUser = history.findIndex((message) => message.role === "user");
  return history
    .slice(Math.max(firstUser, 0))
    .map((message) => ({ role: message.role, content: message.text }));
}

export function chatRoutes(deps: { db: Db; models: ModelLayer }) {
  const app = new Hono();
  // Засега потребителят е един и няма вход.
  const ownerId = LOCAL_OWNER;

  /**
   * Отговорът на KOLEGA като поток от събития, по едно на ред. Отговорът се записва чак
   * когато е цял; при грешка от модела записаното дотук остава и може да се опита пак.
   */
  function streamReply(c: Context, saved: ChatMessage | undefined) {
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
      try {
        const [history, voice] = await Promise.all([
          listMessages(deps.db, ownerId),
          loadVoice(deps.db, ownerId),
        ]);
        const pending: Promise<void>[] = [];
        const reply = await runAgent({
          model: deps.models.modelFor("kolega"),
          instructions: kolegaInstructions(voice),
          messages: toModelMessages(history),
          onTextDelta: (text) => pending.push(emit({ type: "text-delta", text })),
        });
        await Promise.all(pending);
        if (reply.text.trim() === "") {
          throw new Error("Моделът върна празен отговор.");
        }
        const message = await addMessage(deps.db, ownerId, "assistant", reply.text);
        await emit({ type: "done", message });
      } catch (error) {
        // Причината остава тук: към браузъра не тръгва текст от доставчика на модела.
        console.error("KOLEGA не успя да отговори:", error);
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
    return streamReply(c, saved);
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
