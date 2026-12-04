import { fileURLToPath } from "node:url";

/**
 * Времената за изчакване са нарочно щедри: вградената база (PGlite) тръгва бавно,
 * когато машината е натоварена (поука от #49). Тест не бива да пада по време,
 * а само по грешен резултат.
 */
export const timeouts = {
  testTimeout: 120_000,
  hookTimeout: 120_000,
  teardownTimeout: 60_000,
} as const;

/** Спира мрежата и маха ключовете във всеки тест. */
export const setupFiles = [fileURLToPath(new URL("./tests/setup/isolation.ts", import.meta.url))];

/** Към изолацията: по-дълго чакане на екрана в тестовете с jsdom. */
export const domSetupFiles = [
  ...setupFiles,
  fileURLToPath(new URL("./tests/setup/dom.ts", import.meta.url)),
];
