import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { t } from "../i18n/bg.ts";
import { REMEMBER_TOOL } from "../memory/agent-memory.ts";
import type { ModelProvider } from "./layer.ts";

/** Всичко, което AI SDK подава на модела при едно извикване: prompt, tools, избор на tool. */
type StreamOptions = Parameters<MockLanguageModelV4["doStream"]>[0];

/** Фалшивият модел отчита по 10 входни и 5 изходни tokens на извикване. */
const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
};
const stopped = { unified: "stop" as const, raw: undefined };
const calledTools = { unified: "tool-calls" as const, raw: undefined };

/** Колко думи от първото съобщение стават готовото заглавие на фалшивия модел. */
const FAKE_TITLE_WORDS = 4;

/** Извикването иска заглавие на разговор (#210). */
function asksForTitle(options: StreamOptions): boolean {
  const system = options.prompt.find((entry) => entry.role === "system");
  return system?.role === "system" && system.content === t.conversation.titleInstructions;
}

/**
 * Готовото заглавие на фалшивия модел (#210): първите думи от съобщението на потребителя,
 * с главна буква. Не идва от опашката с отговори, затова тестовете не го задават.
 */
export function fakeTitle(userText: string): string {
  const words = (userText.split("\n\n---")[0] ?? "")
    .split(/\s+/)
    .map((word) => word.replace(/[^\p{L}\p{N}-]/gu, ""))
    .filter(Boolean)
    .slice(0, FAKE_TITLE_WORDS);
  const title = words.join(" ");
  return title === "" ? "Разговор" : title.charAt(0).toUpperCase() + title.slice(1);
}

async function titleAnswer(
  options: StreamOptions,
  make: (userText: string) => string | Promise<string> = fakeTitle,
) {
  return {
    content: [{ type: "text" as const, text: await make(lastUserText(options)) }],
    finishReason: stopped,
    usage,
    warnings: [],
  };
}

/** Реже отговора на думи, за да идва на части като от истински модел. */
function chunksOf(text: string): string[] {
  return text.match(/\S+\s*|\s+/g) ?? [];
}

/** Извикване на tool от фалшивия модел. Аргументите са обект или суров текст (и невалиден JSON). */
export type FakeToolCall = {
  toolName: string;
  input: unknown;
};

/**
 * Един отговор на фалшивия модел: само текст или стъпка с текст, извиквания на tools
 * и по желание грешка накрая (каквото е имало преди нея, пак тръгва).
 */
export type FakeAnswer =
  | string
  | {
      text?: string;
      toolCalls?: FakeToolCall[];
      error?: string;
    };

/** Зададен отговор: готов или сметнат от това, което моделът е получил при извикването. */
export type FakeReply = FakeAnswer | ((call: StreamOptions) => FakeAnswer);

/** Какво е получил фалшивият модел при едно извикване. */
export type FakeCall = {
  modelId: string;
  options: StreamOptions;
};

function streamOf(answer: FakeAnswer, chunkDelayInMs: number | null) {
  const step = typeof answer === "string" ? { text: answer } : answer;
  const toolCalls = step.toolCalls ?? [];
  return simulateReadableStream({
    chunks: [
      { type: "stream-start" as const, warnings: [] },
      ...(step.text
        ? [
            { type: "text-start" as const, id: "1" },
            ...chunksOf(step.text).map((delta) => ({
              type: "text-delta" as const,
              id: "1",
              delta,
            })),
            { type: "text-end" as const, id: "1" },
          ]
        : []),
      ...toolCalls.map((call, index) => ({
        type: "tool-call" as const,
        toolCallId: `call-${index + 1}`,
        toolName: call.toolName,
        input: typeof call.input === "string" ? call.input : JSON.stringify(call.input),
      })),
      step.error === undefined
        ? {
            type: "finish" as const,
            finishReason: toolCalls.length > 0 ? calledTools : stopped,
            usage,
          }
        : { type: "error" as const, error: new Error(step.error) },
    ],
    initialDelayInMs: chunkDelayInMs,
    chunkDelayInMs,
  });
}

/**
 * Фалшив доставчик за тестове: без мрежа и без ключ. За всяко име на модел има
 * опашка от зададени отговори, които се връщат по реда си. В `options.calls`
 * се трупа какво е получил моделът.
 */
export function createFakeProvider(
  answers: Record<string, FakeReply[]>,
  options: {
    calls?: FakeCall[];
    /** Друго готово заглавие (#210), например такова, което чака теста. По подразбиране `fakeTitle`. */
    title?: (userText: string) => string | Promise<string>;
  } = {},
): ModelProvider {
  const queues = new Map(Object.entries(answers).map(([id, list]) => [id, [...list]]));

  function next(modelId: string, call: StreamOptions): FakeAnswer {
    const answer = queues.get(modelId)?.shift();
    if (answer === undefined) {
      throw new Error(`Фалшивият модел „${modelId}“ няма зададен отговор за това извикване.`);
    }
    return typeof answer === "function" ? answer(call) : answer;
  }

  return (modelId) =>
    new MockLanguageModelV4({
      provider: "fake",
      modelId,
      doGenerate: async (callOptions) => {
        if (asksForTitle(callOptions)) {
          return titleAnswer(callOptions, options.title);
        }
        const answer = next(modelId, callOptions);
        if (typeof answer !== "string") {
          throw new Error("Фалшивият модел поддържа стъпки с tools само при streaming.");
        }
        return {
          content: [{ type: "text", text: answer }],
          finishReason: stopped,
          usage,
          warnings: [],
        };
      },
      doStream: async (callOptions) => {
        options.calls?.push({ modelId, options: callOptions });
        return { stream: streamOf(next(modelId, callOptions), null) };
      },
    });
}

/** Съобщение с този знак кара ехо модела да падне при първия опит и да мине при втория. */
export const ECHO_FAIL_MARK = "[грешка]";

/** Съобщение с този знак кара ехо модела да вика tool, който не съществува, при всеки опит. */
export const ECHO_BAD_TOOL_MARK = "[инструмент]";

/**
 * Съобщение с този знак кара ехо модела да запомни текста след знака с `remember_fact`
 * и после да отговори както винаги.
 */
export const ECHO_REMEMBER_MARK = "[запомни]";

export function echoAnswer(text: string): string {
  return `Чух те: „${text}“. Аз съм фалшивият модел за проби и отговарям без истински AI.`;
}

function lastUserText(options: StreamOptions): string {
  const message = options.prompt.findLast((entry) => entry.role === "user");
  if (message?.role !== "user") {
    return "";
  }
  return message.content.map((part) => (part.type === "text" ? part.text : "")).join("");
}

/**
 * Ехо моделът посочва страница от документ в инструкциите си: първата, в която се среща
 * дума от поне 5 букви от въпроса. Така и пробите в браузър стигат до линк към страница.
 */
function echoCitation(options: StreamOptions, question: string): string | null {
  const system = options.prompt
    .map((entry) => (entry.role === "system" ? entry.content : ""))
    .join("\n");
  const words = question.toLowerCase().match(/[\p{L}\p{N}]{5,}/gu) ?? [];
  for (const document of system.matchAll(/<document id="([^"]+)"[^>]*>([\s\S]*?)<\/document>/g)) {
    for (const page of (document[2] ?? "").matchAll(/<page number="(\d+)">([\s\S]*?)<\/page>/g)) {
      const text = (page[2] ?? "").toLowerCase();
      if (words.some((word) => text.includes(word))) {
        return `[[doc:${document[1]}#${page[1]}]]`;
      }
    }
  }
  return null;
}

/**
 * Ехо доставчик за проби през истинското приложение (`KOLEGA_MODEL_KOLEGA=fake:echo`):
 * без мрежа и без ключ повтаря последното съобщение на потребителя, бавно и на части.
 */
export function createEchoProvider(options: { chunkDelayInMs: number }): ModelProvider {
  const failedOnce = new Set<string>();

  return (modelId) =>
    new MockLanguageModelV4({
      provider: "fake",
      modelId,
      doGenerate: async (callOptions) => {
        if (asksForTitle(callOptions)) {
          return titleAnswer(callOptions);
        }
        throw new Error("Ехо моделът отговаря само на части (streaming).");
      },
      doStream: async (callOptions) => {
        const text = lastUserText(callOptions);
        const fails = text.includes(ECHO_FAIL_MARK) && !failedOnce.has(text);
        if (fails) {
          failedOnce.add(text);
        }
        const remembered = text.split(ECHO_REMEMBER_MARK)[1]?.trim();
        const answered = callOptions.prompt.at(-1)?.role === "tool";
        const answer = text.includes(ECHO_BAD_TOOL_MARK)
          ? { toolCalls: [{ toolName: "несъществуващ", input: {} }] }
          : remembered && !answered
            ? { toolCalls: [{ toolName: REMEMBER_TOOL, input: { fact: remembered } }] }
            : fails
              ? { text: "Започвам да отговарям, но", error: "Ехо моделът падна нарочно." }
              : [echoAnswer(text), echoCitation(callOptions, text)].filter(Boolean).join(" ");
        return { stream: streamOf(answer, options.chunkDelayInMs) };
      },
    });
}
