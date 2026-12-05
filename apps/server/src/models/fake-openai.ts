import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { t } from "../i18n/bg.ts";
import { fakeTitle } from "./fake.ts";

/** Извикване на tool във формата на OpenAI. Аргументите са обект или суров текст (и невалиден JSON). */
export type FakeOpenAiToolCall = {
  name: string;
  arguments: unknown;
};

/** Един отговор на фалшивия сървър: само текст или текст с извиквания на tools. */
export type FakeOpenAiReply =
  | string
  | {
      text?: string;
      toolCalls?: FakeOpenAiToolCall[];
    };

/** Тялото на заявка към `/chat/completions`, доколкото го четат тестовете. */
export type FakeOpenAiBody = {
  model: string;
  stream?: boolean;
  messages: { role: string; content?: unknown }[];
  tools?: { function: { name: string } }[];
  tool_choice?: unknown;
};

/** Какво е получил фалшивият сървър при една заявка. */
export type FakeOpenAiRequest = {
  method: string;
  path: string;
  authorization: string | undefined;
  body: FakeOpenAiBody | undefined;
};

export type FakeOpenAiServer = {
  /** Адресът, който се слага в `KOLEGA_LOCAL_BASE_URL`. Завършва на `/v1`. */
  baseUrl: string;
  requests: FakeOpenAiRequest[];
  close(): Promise<void>;
};

const usage = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 };

/** Реже отговора на думи, за да идва на части като от истински модел. */
function chunksOf(text: string): string[] {
  return text.match(/\S+\s*|\s+/g) ?? [];
}

function toolCallsOf(reply: Exclude<FakeOpenAiReply, string>) {
  return (reply.toolCalls ?? []).map((call, index) => ({
    index,
    id: `call_${index + 1}`,
    type: "function" as const,
    function: {
      name: call.name,
      arguments:
        typeof call.arguments === "string" ? call.arguments : JSON.stringify(call.arguments),
    },
  }));
}

/** Ако заявката иска заглавие на разговор (#210), готовото заглавие. Иначе `null`. */
function titleOf(body: FakeOpenAiBody): string | null {
  const [system, user] = body.messages;
  if (system?.role !== "system" || system.content !== t.conversation.titleInstructions) {
    return null;
  }
  return fakeTitle(typeof user?.content === "string" ? user.content : "");
}

/**
 * Фалшив OpenAI-съвместим сървър за тестовете: слуша на тази машина и говори като
 * LM Studio, Ollama, vLLM или llama.cpp. Знае `GET /v1/models` и `POST /v1/chat/completions`
 * (цял отговор и streaming). Отговорите са опашка за всяко име на модел или функция от заявката.
 */
export async function startFakeOpenAi(options: {
  models: string[];
  replies?: Record<string, FakeOpenAiReply[]> | ((body: FakeOpenAiBody) => FakeOpenAiReply);
  /** Ако е зададен, заявка без този ключ получава 401. */
  apiKey?: string;
}): Promise<FakeOpenAiServer> {
  const requests: FakeOpenAiRequest[] = [];
  const queues =
    typeof options.replies === "object"
      ? new Map(Object.entries(options.replies).map(([id, list]) => [id, [...list]]))
      : new Map<string, FakeOpenAiReply[]>();

  function replyTo(body: FakeOpenAiBody): FakeOpenAiReply | undefined {
    return typeof options.replies === "function"
      ? options.replies(body)
      : queues.get(body.model)?.shift();
  }

  const server = createServer(async (request, response) => {
    let raw = "";
    for await (const chunk of request) {
      raw += chunk;
    }
    const path = new URL(request.url ?? "/", "http://localhost").pathname;
    const body = raw ? (JSON.parse(raw) as FakeOpenAiBody) : undefined;
    const authorization = request.headers.authorization;
    const json = (status: number, value: unknown) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(value));
    };
    // Заглавието на разговор (#210) е готово и не влиза в опашката и в заявките.
    const title = body ? titleOf(body) : null;
    if (title !== null && !body?.stream) {
      return json(200, {
        id: "chatcmpl-fake",
        created: 0,
        model: body?.model,
        object: "chat.completion",
        choices: [
          { index: 0, message: { role: "assistant", content: title }, finish_reason: "stop" },
        ],
        usage,
      });
    }
    requests.push({ method: request.method ?? "", path, authorization, body });

    const fail = (status: number, message: string) => json(status, { error: { message } });

    if (options.apiKey && authorization !== `Bearer ${options.apiKey}`) {
      return fail(401, "Invalid API key");
    }
    if (request.method === "GET" && path === "/v1/models") {
      return json(200, {
        object: "list",
        data: options.models.map((id) => ({ id, object: "model", owned_by: "fake" })),
      });
    }
    if (request.method !== "POST" || path !== "/v1/chat/completions" || !body) {
      return fail(404, `Unexpected endpoint: ${request.method} ${path}`);
    }
    if (!options.models.includes(body.model)) {
      return fail(404, `Model "${body.model}" not found`);
    }
    const reply = replyTo(body);
    if (reply === undefined) {
      return fail(500, `No scripted reply for model "${body.model}"`);
    }

    const step = typeof reply === "string" ? { text: reply } : reply;
    const toolCalls = toolCallsOf(step);
    const finishReason = toolCalls.length > 0 ? "tool_calls" : "stop";
    const base = { id: "chatcmpl-fake", created: 0, model: body.model };

    if (!body.stream) {
      return json(200, {
        ...base,
        object: "chat.completion",
        choices: [
          {
            index: 0,
            message: {
              role: "assistant",
              content: step.text ?? null,
              ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
            },
            finish_reason: finishReason,
          },
        ],
        usage,
      });
    }

    response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    const send = (choices: unknown[], extra: object = {}) =>
      response.write(
        `data: ${JSON.stringify({ ...base, object: "chat.completion.chunk", choices, ...extra })}\n\n`,
      );
    const delta = (value: object, finish: string | null = null) =>
      send([{ index: 0, delta: value, finish_reason: finish }]);

    delta({ role: "assistant", content: "" });
    for (const content of chunksOf(step.text ?? "")) {
      delta({ content });
    }
    for (const call of toolCalls) {
      delta({ tool_calls: [call] });
    }
    delta({}, finishReason);
    send([], { usage });
    response.end("data: [DONE]\n\n");
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    requests,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}
