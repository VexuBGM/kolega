import { type EmbeddingsConfig, embeddingsConfigFromEnv } from "./documents/embeddings.ts";
import {
  type LocalModelConfig,
  localModelConfigFromEnv,
  type ModelsConfig,
  modelsConfigFromEnv,
} from "./models/config.ts";

export type Env = Record<string, string | undefined>;

export type Config = {
  port: number;
  databaseUrl: string;
  anthropicApiKey: string | undefined;
  /** Връзката с локалния модел за ролите с доставчик `local`. */
  local: LocalModelConfig;
  models: ModelsConfig;
  /** Папка със събраното приложение (apps/web/dist). Когато я има, сървърът поднася и него. */
  webDir: string | undefined;
  /** Папка за документите. Заедно с базата това е всичко за архивиране. */
  documentsDir: string | undefined;
  /** Адресът на Docling (docling-serve), който вади текста от документите. */
  doclingUrl: string | undefined;
  /** `fake` е фалшивият извличач без Docling: за пробите в браузър. */
  extractor: "docling" | "fake";
  /** Embedding моделът за търсенето в големите документи (#70). */
  embeddings: EmbeddingsConfig;
  /** `KOLEGA_DEBUG=1`: адресът `/api/debug/chat` и следата на агентите. Само за разработка. */
  debug: boolean;
};

/** Без `DATABASE_URL` приложението ползва вградена база в папка `.data`, за да тръгва без Docker. */
const DEFAULT_DATABASE_URL = "pglite://.data/pglite";
const DEFAULT_PORT = 3000;

function parsePort(value: string | undefined): number {
  if (!value) {
    return DEFAULT_PORT;
  }
  const port = Number(value);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`PORT трябва да е число между 0 и 65535, а е „${value}“.`);
  }
  return port;
}

export function loadConfig(env: Env): Config {
  return {
    port: parsePort(env.PORT),
    databaseUrl: env.DATABASE_URL || DEFAULT_DATABASE_URL,
    anthropicApiKey: env.KOLEGA_ANTHROPIC_API_KEY || env.ANTHROPIC_API_KEY || undefined,
    local: localModelConfigFromEnv(env),
    models: modelsConfigFromEnv(env),
    webDir: env.KOLEGA_WEB_DIR || undefined,
    documentsDir: env.KOLEGA_DOCUMENTS_DIR || undefined,
    doclingUrl: env.KOLEGA_DOCLING_URL || undefined,
    extractor: env.KOLEGA_EXTRACTOR === "fake" ? "fake" : "docling",
    embeddings: embeddingsConfigFromEnv(env),
    debug: env.KOLEGA_DEBUG === "1",
  };
}
