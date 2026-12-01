import { createAnthropic } from "@ai-sdk/anthropic";
import type { ModelRole } from "@kolega/shared";
import type { LanguageModel } from "ai";
import type { ModelsConfig } from "./config.ts";
import { createEchoProvider } from "./fake.ts";

/** Модел, който може да се подаде на `generateText` и `streamText`. */
export type Model = Exclude<LanguageModel, string>;

/** Доставчик: по име на модел връща модел за Vercel AI SDK. */
export type ModelProvider = (modelId: string) => Model;

export type ModelLayer = {
  /** Моделът за дадена роля според конфигурацията. Кодът никога не назовава модел сам. */
  modelFor(role: ModelRole): Model;
};

export function createModelLayer(options: {
  models: ModelsConfig;
  providers: Record<string, ModelProvider>;
}): ModelLayer {
  return {
    modelFor(role) {
      const ref = options.models[role];
      const provider = options.providers[ref.provider];
      if (!provider) {
        const known = Object.keys(options.providers).join(", ");
        throw new Error(
          `Непознат доставчик на модели „${ref.provider}“ за роля „${role}“. Познати: ${known}.`,
        );
      }
      return provider(ref.model);
    },
  };
}

/** Пауза между парчетата на ехо модела, за да се вижда как отговорът се пише. */
const ECHO_CHUNK_DELAY_MS = 40;

/**
 * Доставчиците в основата. Нов доставчик (например локален модел) се добавя тук,
 * а ролите го избират от конфигурацията.
 */
export function defaultProviders(options: {
  anthropicApiKey: string | undefined;
}): Record<string, ModelProvider> {
  return {
    anthropic(modelId) {
      if (!options.anthropicApiKey) {
        throw new Error(
          "Липсва ключ за Claude. Сложи KOLEGA_ANTHROPIC_API_KEY (или ANTHROPIC_API_KEY) в .env.",
        );
      }
      return createAnthropic({ apiKey: options.anthropicApiKey })(modelId);
    },
    // „fake:echo“ е за проби и за тестовете в браузър: без мрежа и без ключ.
    fake: createEchoProvider({ chunkDelayInMs: ECHO_CHUNK_DELAY_MS }),
  };
}
