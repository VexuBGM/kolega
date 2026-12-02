import { MODEL_ROLES, type ModelRole } from "@kolega/shared";

/** Кой модел от кой доставчик, например `anthropic` и `claude-sonnet-5-5`. */
export type ModelRef = {
  provider: string;
  model: string;
};

export type ModelsConfig = Record<ModelRole, ModelRef>;

/** Начални стойности от „Изисквания към AI модела“ #18. */
export const DEFAULT_MODELS: ModelsConfig = {
  kolega: { provider: "anthropic", model: "claude-sonnet-5-5" },
  colleague: { provider: "anthropic", model: "claude-sonnet-5-5" },
  builder: { provider: "anthropic", model: "claude-sonnet-5-5" },
  codegen: { provider: "anthropic", model: "claude-opus-5-5" },
};

/** Променливата на средата за всяка роля. Стойността е „доставчик:модел“. */
export const MODEL_ENV: Record<ModelRole, string> = {
  kolega: "KOLEGA_MODEL_KOLEGA",
  colleague: "KOLEGA_MODEL_COLLEAGUE",
  builder: "KOLEGA_MODEL_BUILDER",
  codegen: "KOLEGA_MODEL_CODEGEN",
};

/**
 * Връзката с локален модел през OpenAI-съвместим адрес (LM Studio, Ollama, vLLM, llama.cpp
 * и всеки друг, който говори същия протокол). Ползват я ролите с доставчик `local`.
 */
export type LocalModelConfig = {
  /** Адресът до `/v1` включително, например `http://localhost:1234/v1`. */
  baseUrl: string | undefined;
  /** Ключ, ако сървърът иска. Повечето локални сървъри не искат. */
  apiKey: string | undefined;
};

/** Името на доставчика за локален модел в „доставчик:модел“. */
export const LOCAL_PROVIDER = "local";

export function localModelConfigFromEnv(env: Record<string, string | undefined>): LocalModelConfig {
  return {
    baseUrl: env.KOLEGA_LOCAL_BASE_URL?.trim().replace(/\/+$/, "") || undefined,
    apiKey: env.KOLEGA_LOCAL_API_KEY?.trim() || undefined,
  };
}

function parseModelRef(name: string, value: string): ModelRef {
  const separator = value.indexOf(":");
  const provider = value.slice(0, separator).trim();
  const model = value.slice(separator + 1).trim();
  if (separator < 1 || !model) {
    throw new Error(`${name} трябва да е във вида „доставчик:модел“, а е „${value}“.`);
  }
  return { provider, model };
}

export function modelsConfigFromEnv(env: Record<string, string | undefined>): ModelsConfig {
  const config = { ...DEFAULT_MODELS };
  for (const role of MODEL_ROLES) {
    const name = MODEL_ENV[role];
    const value = env[name];
    if (value) {
      config[role] = parseModelRef(name, value);
    }
  }
  return config;
}
