import type { ChatStreamEvent } from "@kolega/shared";
import { describe, expect, it } from "vitest";
import { createChatApi } from "./chat-api";

type Call = { input: string; init: RequestInit | undefined };

/** Отговор, чието тяло идва на зададените парчета байтове. */
function streamed(chunks: Uint8Array[], status = 200): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });
  return new Response(body, { status });
}

function lines(events: ChatStreamEvent[]): Uint8Array {
  return new TextEncoder().encode(events.map((event) => `${JSON.stringify(event)}\n`).join(""));
}

/** Реже байтовете на парчета по `size`, за да паднат границите и насред буква. */
function sliced(bytes: Uint8Array, size: number): Uint8Array[] {
  const chunks: Uint8Array[] = [];
  for (let start = 0; start < bytes.length; start += size) {
    chunks.push(bytes.slice(start, start + size));
  }
  return chunks;
}

const userMessage = {
  id: 2,
  role: "user" as const,
  text: "Здравей",
  createdAt: "2026-12-01T20:00:00.000Z",
};
const answer = { id: 3, role: "assistant" as const, text: "Здрасти, как си?", createdAt: "" };
const reply: ChatStreamEvent[] = [
  { type: "user-message", message: userMessage },
  { type: "text-delta", text: "Здрасти, " },
  { type: "text-delta", text: "как си?" },
  { type: "done", message: answer },
];

function apiWith(respond: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const api = createChatApi(async (input, init) => {
    const call = { input, init };
    calls.push(call);
    return respond(call);
  });
  return { api, calls };
}

describe("createChatApi", () => {
  it("зарежда разговора от /api/chat", async () => {
    const { api, calls } = apiWith(() => Response.json({ messages: [userMessage] }));

    expect(await api.load()).toEqual([userMessage]);
    expect(calls.map((call) => call.input)).toEqual(["/api/chat"]);
  });

  it("хвърля грешка, ако разговорът не се зареди", async () => {
    const { api } = apiWith(() => new Response("няма", { status: 500 }));

    await expect(api.load()).rejects.toThrow();
  });

  it("праща съобщението и подава събитията едно по едно", async () => {
    const { api, calls } = apiWith(() => streamed([lines(reply)]));
    const seen: ChatStreamEvent[] = [];

    await api.send("Здравей", (event) => seen.push(event));

    expect(seen).toEqual(reply);
    expect(calls[0]?.input).toBe("/api/chat/messages");
    expect(calls[0]?.init?.method).toBe("POST");
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ text: "Здравей" });
  });

  it("сглобява събитията, както и да са нарязани по мрежата", async () => {
    for (const size of [1, 3, 7, 64]) {
      const { api } = apiWith(() => streamed(sliced(lines(reply), size)));
      const seen: ChatStreamEvent[] = [];

      await api.send("Здравей", (event) => seen.push(event));

      expect(seen, `парчета по ${size} байта`).toEqual(reply);
    }
  });

  it("подава всяко парче веднага, без да чака края на отговора", async () => {
    let push: (events: ChatStreamEvent[]) => void = () => {};
    let close: () => void = () => {};
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        push = (events) => controller.enqueue(lines(events));
        close = () => controller.close();
      },
    });
    const { api } = apiWith(() => new Response(body));
    const seen: ChatStreamEvent[] = [];
    const finished = api.send("Здравей", (event) => seen.push(event));

    push(reply.slice(0, 2));
    await expect.poll(() => seen).toEqual(reply.slice(0, 2));

    push(reply.slice(2));
    close();
    await finished;
    expect(seen).toEqual(reply);
  });

  it("повторният опит вика /api/chat/retry", async () => {
    const { api, calls } = apiWith(() => streamed([lines(reply.slice(1))]));
    const seen: ChatStreamEvent[] = [];

    await api.retry((event) => seen.push(event));

    expect(calls[0]?.input).toBe("/api/chat/retry");
    expect(calls[0]?.init?.method).toBe("POST");
    expect(seen).toEqual(reply.slice(1));
  });

  it("хвърля грешка, ако сървърът откаже съобщението", async () => {
    const { api } = apiWith(() => new Response("няма", { status: 500 }));
    const seen: ChatStreamEvent[] = [];

    await expect(api.send("Здравей", (event) => seen.push(event))).rejects.toThrow();
    expect(seen).toEqual([]);
  });

  it("хвърля грешка, ако отговорът прекъсне, преди да е свършил", async () => {
    const { api } = apiWith(() => streamed([lines(reply.slice(0, 2))]));
    const seen: ChatStreamEvent[] = [];

    await expect(api.send("Здравей", (event) => seen.push(event))).rejects.toThrow();
    expect(seen).toEqual(reply.slice(0, 2));
  });

  it("отговор, завършил с грешка от модела, не е прекъсване", async () => {
    const failed: ChatStreamEvent[] = [
      { type: "user-message", message: userMessage },
      { type: "error" },
    ];
    const { api } = apiWith(() => streamed([lines(failed)]));
    const seen: ChatStreamEvent[] = [];

    await api.send("Здравей", (event) => seen.push(event));

    expect(seen).toEqual(failed);
  });
});
