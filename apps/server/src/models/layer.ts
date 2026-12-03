import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { ModelRole } from "@kolega/shared";
import type { LanguageModel } from "ai";
import {
  LOCAL_PROVIDER,
  type LocalModelConfig,
  type ModelRef,
  type ModelsConfig,
} from "./config.ts";
import { createEchoProvider } from "./fake.ts";

/** Модел, който може да се подаде на `generateText` и `streamText`. */
export type Model = Exclude<LanguageModel, string>;

/** Доставчик: по име на модел връща модел за Vercel AI SDK. */
export type ModelProvider = (modelId: string) => Model;

export type ModelLayer = {
  /** Моделът за дадена роля според конфигурацията. Кодът никога не назовава модел сам. */
  modelFor(role: ModelRole): Model;
  /** Моделите по роля от конфигурацията на сървъра, преди изборите в настройките. */
  readonly models: ModelsConfig;
  /** Същият слой, но с други модели за някои роли (изборът от настройките, #67). */
  withModels(overrides: Partial<ModelsConfig>): ModelLayer;
};

export function createModelLayer(options: {
  models: ModelsConfig;
  providers: Record<string, ModelProvider>;
}): ModelLayer {
  function modelOf(role: ModelRole, ref: ModelRef): Model {
    const provider = options.providers[ref.provider];
    if (!provider) {
      const known = Object.keys(options.providers).join(", ");
      throw new Error(
        `Непознат доставчик на модели „${ref.provider}“ за роля „${role}“. Познати: ${known}.`,
      );
    }
    return provider(ref.model);
  }
  return {
    models: options.models,
    modelFor: (role) => modelOf(role, options.models[role]),
    withModels: (overrides) =>
      createModelLayer({ ...options, models: { ...options.models, ...overrides } }),
  };
}

/** Пауза между парчетата на ехо модела, за да се вижда как отговорът се пише. */
const ECHO_CHUNK_DELAY_MS = 40;

/**
 * Доставчиците в основата: Claude, локален модел през OpenAI-съвместим адрес и фалшивият
 * за проби. Нов доставчик се добавя тук, а ролите го избират от конфигурацията.
 */
export function defaultProviders(options: {
  anthropicApiKey: string | undefined;
  local?: LocalModelConfig;
}): Record<string, ModelProvider> {
  const local = options.local;
  return {
    [LOCAL_PROVIDER](modelId) {
      if (!local?.baseUrl) {
        throw new Error("Липсва адрес на локалния модел. Сложи KOLEGA_LOCAL_BASE_URL в .env.");
      }
      return createOpenAICompatible({
        name: LOCAL_PROVIDER,
        baseURL: local.baseUrl,
        apiKey: local.apiKey,
        // Без това OpenAI-съвместимите сървъри не връщат tokens при streaming.
        includeUsage: true,
      })(modelId);
    },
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
