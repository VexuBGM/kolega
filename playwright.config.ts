import { defineConfig, devices } from "@playwright/test";

// Собствени портове, за да не пречат на вече пуснат `pnpm dev`.
const serverPort = 3187;
const webPort = 4187;

export default defineConfig({
  testDir: "e2e",
  // Щедри времена: тест пада по грешен резултат, не по натоварена машина (поука от #49).
  timeout: 120_000,
  expect: { timeout: 60_000 },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: "list",
  use: {
    baseURL: `http://localhost:${webPort}`,
    locale: "bg-BG",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "pnpm dev",
    // Готово е чак когато приложението стига до сървъра и базата, не само когато Vite е тръгнал.
    url: `http://localhost:${webPort}/api/health`,
    timeout: 180_000,
    reuseExistingServer: false,
    env: {
      PORT: String(serverPort),
      WEB_PORT: String(webPort),
      DATABASE_URL: "pglite://memory",
      KOLEGA_ANTHROPIC_API_KEY: "",
      ANTHROPIC_API_KEY: "",
      // KOLEGA говори с ехо модела: без мрежа и без ключ.
      KOLEGA_MODEL_KOLEGA: "fake:echo",
      // Колегите също: по име се стига до тях и без моделът да предава.
      KOLEGA_MODEL_COLLEAGUE: "fake:echo",
    },
  },
});
