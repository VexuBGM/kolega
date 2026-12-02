/**
 * Embedding модел зад интерфейс (#70): търсенето не знае кой модел е отдолу, а името му
 * се пази при всеки вектор. В основата е `bge-m3` през OpenAI-съвместим адрес
 * (`/v1/embeddings`: Ollama, Infinity, text-embeddings-inference, vLLM и др.).
 */
export type Embedder = {
  /** Името на модела, записано при всеки вектор. */
  readonly model: string;
  /** По един вектор на текст, в същия ред. */
  embed(texts: string[]): Promise<number[][]>;
};

/** Моделът по подразбиране: многоезичен, с български, лиценз MIT (#38). */
export const DEFAULT_EMBEDDING_MODEL = "bge-m3";

/** Колко текста се пращат наведнъж. */
const BATCH = 32;

/** Embeddings през OpenAI-съвместим адрес до `/v1` включително. */
export function openAiEmbedder(options: {
  baseUrl: string;
  model: string;
  apiKey?: string | undefined;
  fetchImpl?: typeof fetch;
}): Embedder {
  const fetchImpl = options.fetchImpl ?? fetch;
  const base = options.baseUrl.replace(/\/+$/, "");
  return {
    model: options.model,
    async embed(texts) {
      const vectors: number[][] = [];
      for (let start = 0; start < texts.length; start += BATCH) {
        const response = await fetchImpl(`${base}/embeddings`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(options.apiKey ? { authorization: `Bearer ${options.apiKey}` } : {}),
          },
          body: JSON.stringify({ model: options.model, input: texts.slice(start, start + BATCH) }),
        });
        if (!response.ok) {
          throw new Error(`Embedding моделът върна ${response.status}: ${await response.text()}`);
        }
        const body = (await response.json()) as { data: { index: number; embedding: number[] }[] };
        const batch = [...body.data].sort((a, b) => a.index - b.index);
        vectors.push(...batch.map((item) => item.embedding));
      }
      return vectors;
    },
  };
}

/** Думите на текст с малки букви: букви и цифри, без препинателни знаци. */
export function wordsOf(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

/**
 * Груба основа на българска дума: без последните две букви на по-дългите думи. PostgreSQL
 * няма български stemmer, а така „цикъл“, „цикъла“ и „циклите“ се срещат по-често.
 */
export function stemOf(word: string): string {
  if (word.length <= 4) {
    return word;
  }
  return word.slice(0, Math.min(7, Math.max(4, word.length - 2)));
}

const FAKE_DIMENSIONS = 256;

/** FNV-1a: един и същ знак за една и съща основа, без зависимости. */
function hash(text: string): number {
  let value = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 0x01000193);
  }
  return value >>> 0;
}

/**
 * Фалшивият embedding модел за `pnpm check`: без GPU и мрежа. Векторът е броят на основите
 * на думите, разхвърлени по 256 места. Текстове с общи думи са близо, а другите не.
 */
export const fakeEmbedder: Embedder = {
  model: "fake:words",
  async embed(texts) {
    return texts.map((text) => {
      const vector = new Array<number>(FAKE_DIMENSIONS).fill(0);
      for (const word of wordsOf(text)) {
        const index = hash(stemOf(word)) % FAKE_DIMENSIONS;
        vector[index] = (vector[index] ?? 0) + 1;
      }
      const length = Math.hypot(...vector) || 1;
      return vector.map((value) => value / length);
    });
  },
};

/** Връзката с embedding модела от средата. */
export type EmbeddingsConfig = {
  /** `KOLEGA_EMBEDDINGS_URL`: адресът до `/v1`, или `fake` за фалшивия модел. */
  url: string | undefined;
  /** `KOLEGA_EMBEDDINGS_MODEL`, по подразбиране bge-m3. */
  model: string;
  /** `KOLEGA_EMBEDDINGS_API_KEY`, ако сървърът иска ключ. */
  apiKey: string | undefined;
};

export function embeddingsConfigFromEnv(env: Record<string, string | undefined>): EmbeddingsConfig {
  return {
    url: env.KOLEGA_EMBEDDINGS_URL?.trim() || undefined,
    model: env.KOLEGA_EMBEDDINGS_MODEL?.trim() || DEFAULT_EMBEDDING_MODEL,
    apiKey: env.KOLEGA_EMBEDDINGS_API_KEY?.trim() || undefined,
  };
}

/** Embedding моделът по настройките. Без адрес няма модел и се търси само по думи. */
export function embedderOf(config: EmbeddingsConfig): Embedder | null {
  if (!config.url) {
    return null;
  }
  if (config.url === "fake") {
    return fakeEmbedder;
  }
  return openAiEmbedder({ baseUrl: config.url, model: config.model, apiKey: config.apiKey });
}
