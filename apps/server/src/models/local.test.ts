import { type ChatStreamEvent, MODEL_ROLES } from "@kolega/shared";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { type AgentTool, runAgent, ToolCallError } from "../chat/agent.ts";
import { titlesIdle } from "../chat/titles.ts";
import { loadConfig } from "../config.ts";
import { type RunningServer, startServer } from "../server.ts";
import { type FakeOpenAiReply, type FakeOpenAiServer, startFakeOpenAi } from "./fake-openai.ts";
import { createModelLayer, defaultProviders } from "./layer.ts";

// Локалният модел тук е фалшив OpenAI-съвместим сървър, пуснат в самия тест на тази машина:
// истинска заявка по HTTP, но без мрежа и без истински модел.

const closers: (() => Promise<void>)[] = [];

afterEach(async () => {
  // Заглавията на разговорите се правят на заден план: сървърите се спират след тях.
  await titlesIdle();
  for (const close of closers.splice(0).reverse()) {
    await close();
  }
});

async function fakeOpenAi(options: Parameters<typeof startFakeOpenAi>[0]) {
  const server = await startFakeOpenAi(options);
  closers.push(() => server.close());
  return server;
}

/** Приложението, пуснато както с `.env`: само от променливи на средата. */
async function appFromEnv(env: Record<string, string>): Promise<RunningServer> {
  const server = await startServer(
    loadConfig({ PORT: "0", DATABASE_URL: "pglite://memory", ...env }),
  );
  closers.push(() => server.close());
  return server;
}

/** Слоят за модели, както го сглобява приложението от `.env`, без ключ за Claude. */
function layerFromEnv(env: Record<string, string>) {
  const config = loadConfig(env);
  return createModelLayer({
    models: config.models,
    providers: defaultProviders({ anthropicApiKey: config.anthropicApiKey, local: config.local }),
  });
}

async function send(app: RunningServer, text: string): Promise<ChatStreamEvent[]> {
  const response = await fetch(`http://localhost:${app.port}/api/chat/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text }),
  });
  expect(response.status).toBe(200);
  return (await response.text())
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as ChatStreamEvent);
}

function textOf(events: ChatStreamEvent[]) {
  return events.map((event) => (event.type === "text-delta" ? event.text : "")).join("");
}

/** Tool за тестовете: записва тренировка и помни с какво е викан. */
function workoutTool() {
  const inputs: unknown[] = [];
  const tool: AgentTool = {
    description: "Записва тренировка.",
    inputSchema: z.object({ vid: z.string(), minuti: z.number() }),
    execute: async (input: { vid: string; minuti: number }) => {
      inputs.push(input);
      return { zapisano: true };
    },
  };
  return { tool, inputs };
}

const question = [{ role: "user" as const, content: "Записах 30 минути бягане." }];
const allLocal = {
  KOLEGA_MODEL_KOLEGA: "local:model-kolega",
  KOLEGA_MODEL_COLLEAGUE: "local:model-colleague",
  KOLEGA_MODEL_BUILDER: "local:model-builder",
  KOLEGA_MODEL_CODEGEN: "local:model-codegen",
};

describe("приложението с локален модел", () => {
  it("само с локален адрес и без ключ за Claude тръгва и чатът с KOLEGA отговаря на части", async () => {
    const answer = "Небето е синьо, защото въздухът разсейва най-силно синята светлина.";
    const local = await fakeOpenAi({
      models: ["проба/модел-1"],
      replies: { "проба/модел-1": [answer] },
    });
    const app = await appFromEnv({
      KOLEGA_LOCAL_BASE_URL: local.baseUrl,
      KOLEGA_MODEL_KOLEGA: "local:проба/модел-1",
    });

    const events = await send(app, "Защо небето е синьо?");

    expect(events[0]?.type).toBe("user-message");
    expect(events.filter((event) => event.type === "text-delta").length).toBeGreaterThan(1);
    expect(textOf(events)).toBe(answer);
    expect(events.at(-1)).toMatchObject({ type: "done", message: { text: answer } });

    // Локалният сървър е получил streaming заявка със същия разговор и инструкциите на KOLEGA.
    const request = local.requests.find((entry) => entry.path === "/v1/chat/completions");
    expect(request?.body?.stream).toBe(true);
    expect(request?.body?.model).toBe("проба/модел-1");
    expect(request?.body?.messages[0]?.role).toBe("system");
    expect(JSON.stringify(request?.body?.messages.at(-1))).toContain("Защо небето е синьо?");
    // Без ключ в `.env` към локалния сървър не тръгва ключ.
    expect(request?.authorization).toBeUndefined();
  });

  it("ключът за локалния сървър, ако има, тръгва със заявката", async () => {
    const local = await fakeOpenAi({
      models: ["m"],
      replies: { m: ["Здравей!"] },
      apiKey: "test-key",
    });
    const app = await appFromEnv({
      KOLEGA_LOCAL_BASE_URL: `${local.baseUrl}/`,
      KOLEGA_LOCAL_API_KEY: "test-key",
      KOLEGA_MODEL_KOLEGA: "local:m",
    });

    const events = await send(app, "Здравей");

    expect(events.at(-1)).toMatchObject({ type: "done", message: { text: "Здравей!" } });
    expect(local.requests[0]?.authorization).toBe("Bearer test-key");
  });

  it("недостъпен адрес дава грешка в чата, а съобщението остава записано", async () => {
    const local = await startFakeOpenAi({ models: ["m"] });
    await local.close();
    const app = await appFromEnv({
      KOLEGA_LOCAL_BASE_URL: local.baseUrl,
      KOLEGA_MODEL_KOLEGA: "local:m",
    });

    const events = await send(app, "Здравей");

    expect(events.map((event) => event.type)).toEqual(["user-message", "error"]);
    // Към браузъра не тръгва нито адресът, нито текст от доставчика.
    expect(JSON.stringify(events)).not.toContain("127.0.0.1");
    const history = await fetch(`http://localhost:${app.port}/api/chat`);
    expect(JSON.stringify(await history.json())).toContain("Здравей");
  });

  it("невалидни извиквания на tool и след поправките дават разбираема причина, не грешка от сървъра", async () => {
    const local = await fakeOpenAi({
      models: ["m"],
      // Моделът упорито вика tool, който не съществува.
      replies: () => ({ toolCalls: [{ name: "izmislen_tool", arguments: { a: 1 } }] }),
    });
    const app = await appFromEnv({
      KOLEGA_LOCAL_BASE_URL: local.baseUrl,
      KOLEGA_MODEL_KOLEGA: "local:m",
    });

    const events = await send(app, "Запиши тренировка");

    expect(events.at(-1)).toEqual({ type: "error", reason: "tool-calls" });
    expect(JSON.stringify(events)).not.toContain("izmislen_tool");
    // Първи опит и две поправки, после спира: не върти до края на стъпките.
    expect(local.requests).toHaveLength(3);
    // При втория опит моделът е видял грешката си като резултат от tool.
    expect(JSON.stringify(local.requests[1]?.body?.messages)).toContain("Няма tool");
  });
});

describe("четирите роли през локалния модел", () => {
  it.each(MODEL_ROLES)(
    "роля %s отговаря на части и вика tool през локалния адрес",
    async (role) => {
      const model = `model-${role}`;
      const local = await fakeOpenAi({
        models: [model],
        replies: {
          [model]: [
            { toolCalls: [{ name: "zapishi", arguments: { vid: "бягане", minuti: 30 } }] },
            `Готово, записах го. Тук е ${role}.`,
          ],
        },
      });
      const layer = layerFromEnv({ ...allLocal, KOLEGA_LOCAL_BASE_URL: local.baseUrl });
      const { tool, inputs } = workoutTool();
      const parts: string[] = [];

      const result = await runAgent({
        model: layer.modelFor(role),
        instructions: "Записвай тренировките с tool.",
        messages: question,
        tools: { zapishi: tool },
        onTextDelta: (text) => parts.push(text),
      });

      expect(result.text).toBe(`Готово, записах го. Тук е ${role}.`);
      expect(parts.length).toBeGreaterThan(1);
      expect(inputs).toEqual([{ vid: "бягане", minuti: 30 }]);
      expect(result.usage).toEqual({ inputTokens: 20, outputTokens: 10 });
      // Моделът е получил описанието на tool-а и сам решава дали да го вика.
      expect(local.requests[0]?.body?.tools?.map((entry) => entry.function.name)).toEqual([
        "zapishi",
      ]);
      expect(local.requests[0]?.body?.tool_choice).toBe("auto");
    },
  );

  it("и четирите минават едновременно през локалния модел, без ключ за Claude", async () => {
    const replies = Object.fromEntries(
      MODEL_ROLES.map((role) => [`model-${role}`, [`Отговор от ${role}.`] as FakeOpenAiReply[]]),
    );
    const local = await fakeOpenAi({ models: Object.keys(replies), replies });
    const layer = layerFromEnv({ ...allLocal, KOLEGA_LOCAL_BASE_URL: local.baseUrl });

    const results = await Promise.all(
      MODEL_ROLES.map((role) =>
        runAgent({ model: layer.modelFor(role), instructions: "", messages: question }),
      ),
    );

    expect(results.map((result) => result.text)).toEqual(
      MODEL_ROLES.map((role) => `Отговор от ${role}.`),
    );
    expect(local.requests.map((request) => request.body?.model).sort()).toEqual(
      MODEL_ROLES.map((role) => `model-${role}`).sort(),
    );
  });

  it("ролите са независими: чатът може да е локален, а строителят с Claude", () => {
    const layer = layerFromEnv({
      KOLEGA_LOCAL_BASE_URL: "http://localhost:1234/v1",
      KOLEGA_ANTHROPIC_API_KEY: "ключ-за-теста",
      KOLEGA_MODEL_KOLEGA: "local:model-kolega",
    });

    expect(layer.modelFor("kolega").provider).toContain("local");
    expect(layer.modelFor("kolega").modelId).toBe("model-kolega");
    expect(layer.modelFor("builder").provider).toContain("anthropic");
    expect(layer.modelFor("builder").modelId).toBe("claude-sonnet-5-5");
  });

  it("връщането към Claude е смяна на същите променливи", () => {
    const layer = layerFromEnv({
      KOLEGA_LOCAL_BASE_URL: "http://localhost:1234/v1",
      KOLEGA_ANTHROPIC_API_KEY: "ключ-за-теста",
      KOLEGA_MODEL_KOLEGA: "",
    });

    for (const role of MODEL_ROLES) {
      expect(layer.modelFor(role).provider).toContain("anthropic");
    }
  });

  it("роля с локален модел без адрес дава ясна грешка", () => {
    const layer = layerFromEnv(allLocal);

    expect(() => layer.modelFor("kolega")).toThrow("KOLEGA_LOCAL_BASE_URL");
  });
});

describe("tools през локалния модел", () => {
  async function localModel(replies: FakeOpenAiReply[]): Promise<{
    local: FakeOpenAiServer;
    model: ReturnType<ReturnType<typeof layerFromEnv>["modelFor"]>;
  }> {
    const local = await fakeOpenAi({ models: ["m"], replies: { m: replies } });
    const layer = layerFromEnv({
      KOLEGA_LOCAL_BASE_URL: local.baseUrl,
      KOLEGA_MODEL_BUILDER: "local:m",
    });
    return { local, model: layer.modelFor("builder") };
  }

  /** Какво е видял моделът като резултати от tools при дадена заявка. */
  function toolMessages(local: FakeOpenAiServer, index: number) {
    return (local.requests[index]?.body?.messages ?? [])
      .filter((message) => message.role === "tool")
      .map((message) => String(message.content));
  }

  it("невалидни аргументи минават през Zod, връщат се на модела и поправеният опит се изпълнява", async () => {
    const { local, model } = await localModel([
      { toolCalls: [{ name: "zapishi", arguments: { vid: "бягане", minuti: "тридесет" } }] },
      { toolCalls: [{ name: "zapishi", arguments: { vid: "бягане", minuti: 30 } }] },
      "Записах 30 минути бягане.",
    ]);
    const { tool, inputs } = workoutTool();

    const result = await runAgent({
      model,
      instructions: "",
      messages: question,
      tools: { zapishi: tool },
    });

    // Сгрешеното извикване не е стигнало до tool-а.
    expect(inputs).toEqual([{ vid: "бягане", minuti: 30 }]);
    expect(result.text).toBe("Записах 30 минути бягане.");
    const seen = toolMessages(local, 1);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain("Невалидни аргументи");
    expect(seen[0]).toContain("minuti");
  });

  it("аргументи, които не са JSON, също се връщат на модела за поправка", async () => {
    const { local, model } = await localModel([
      { toolCalls: [{ name: "zapishi", arguments: '{"vid": "бягане", minuti' }] },
      { toolCalls: [{ name: "zapishi", arguments: { vid: "бягане", minuti: 30 } }] },
      "Готово.",
    ]);
    const { tool, inputs } = workoutTool();

    const result = await runAgent({
      model,
      instructions: "",
      messages: question,
      tools: { zapishi: tool },
    });

    expect(inputs).toEqual([{ vid: "бягане", minuti: 30 }]);
    expect(result.text).toBe("Готово.");
    expect(toolMessages(local, 1)[0]).toContain("не са валиден JSON");
  });

  it("ако и след поправките не става, спира с ToolCallError, без да изпълни tool-а", async () => {
    const wrong = { toolCalls: [{ name: "zapishi", arguments: { vid: 5 } }] };
    const { local, model } = await localModel([wrong, wrong, wrong, wrong, wrong]);
    const { tool, inputs } = workoutTool();

    await expect(
      runAgent({ model, instructions: "", messages: question, tools: { zapishi: tool } }),
    ).rejects.toBeInstanceOf(ToolCallError);

    expect(inputs).toEqual([]);
    expect(local.requests).toHaveLength(3);
  });
});
