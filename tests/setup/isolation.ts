/**
 * Изолация на тестовете: `pnpm check` не иска ключ за AI, Docker или мрежа.
 * Ключовете и адресът на базата се махат от средата, а всяка заявка извън
 * тази машина се отказва с грешка.
 */
export const REMOVED_ENV = [
  "KOLEGA_ANTHROPIC_API_KEY",
  "ANTHROPIC_API_KEY",
  "DATABASE_URL",
  "KOLEGA_LOCAL_BASE_URL",
  "KOLEGA_LOCAL_API_KEY",
  // Тестовете ползват фалшивия извличач на текст, не Docling.
  "KOLEGA_DOCLING_URL",
];

for (const name of REMOVED_ENV) {
  delete process.env[name];
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const realFetch = globalThis.fetch;

function urlOf(input: Parameters<typeof fetch>[0]): URL {
  const raw = typeof input === "string" || input instanceof URL ? String(input) : input.url;
  return new URL(raw, "http://localhost");
}

globalThis.fetch = (input, init) => {
  const url = urlOf(input);
  if (!LOCAL_HOSTS.has(url.hostname)) {
    return Promise.reject(
      new Error(`Тестовете работят без мрежа. Отказана заявка към ${url.host}`),
    );
  }
  return realFetch(input, init);
};
