import { defineConfig, devices } from "@playwright/test";

/**
 * Проверка на истинския Docker образ: `pnpm docker:smoke`. Иска Docker, затова не е част
 * от `pnpm check`. Пуска се в GitHub Actions на всеки PR. Самият тест вдига и сваля
 * `docker compose` (docker/smoke.spec.ts).
 */
export const smokePort = 3287;

export default defineConfig({
  testDir: "docker",
  // Първото събиране на образа и тегленето на PostgreSQL отнемат минути.
  timeout: 20 * 60_000,
  expect: { timeout: 60_000 },
  workers: 1,
  forbidOnly: !!process.env.CI,
  reporter: "list",
  use: {
    baseURL: `http://localhost:${smokePort}`,
    locale: "bg-BG",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
