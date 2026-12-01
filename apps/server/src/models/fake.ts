import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import type { ModelProvider } from "./layer.ts";

const usage = {
  inputTokens: { total: 0, noCache: 0, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 0, text: 0, reasoning: 0 },
};
const finishReason = { unified: "stop" as const, raw: undefined };

/** Реже отговора на думи, за да идва на части като от истински модел. */
function chunksOf(text: string): string[] {
  return text.match(/\S+\s*|\s+/g) ?? [];
}

/**
 * Фалшив доставчик за тестове: без мрежа и без ключ. За всяко име на модел има
 * опашка от зададени отговори, които се връщат по реда си.
 */
export function createFakeProvider(answers: Record<string, string[]>): ModelProvider {
  const queues = new Map(Object.entries(answers).map(([id, list]) => [id, [...list]]));

  function next(modelId: string): string {
    const answer = queues.get(modelId)?.shift();
    if (answer === undefined) {
      throw new Error(`Фалшивият модел „${modelId}“ няма зададен отговор за това извикване.`);
    }
    return answer;
  }

  return (modelId) =>
    new MockLanguageModelV4({
      provider: "fake",
      modelId,
      doGenerate: async () => ({
        content: [{ type: "text", text: next(modelId) }],
        finishReason,
        usage,
        warnings: [],
      }),
      doStream: async () => {
        const text = next(modelId);
        return {
          stream: simulateReadableStream({
            chunks: [
              { type: "stream-start" as const, warnings: [] },
              { type: "text-start" as const, id: "1" },
              ...chunksOf(text).map((delta) => ({ type: "text-delta" as const, id: "1", delta })),
              { type: "text-end" as const, id: "1" },
              { type: "finish" as const, finishReason, usage },
            ],
            initialDelayInMs: null,
            chunkDelayInMs: null,
          }),
        };
      },
    });
}
