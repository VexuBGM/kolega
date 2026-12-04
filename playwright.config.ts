import { defineConfig, devices } from "@playwright/test";

// Собствени портове, за да не пречат на вече пуснат `pnpm dev`.
// Друг worktree, който пуска e2e едновременно, ги сменя с E2E_SERVER_PORT и E2E_WEB_PORT (#83, #176).
const serverPort = Number(process.env.E2E_SERVER_PORT ?? 3187);
const webPort = Number(process.env.E2E_WEB_PORT ?? 4187);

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
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
      testIgnore: ["documents.spec.ts", "new-chat.spec.ts"],
    },
    // Документите говорят в същия чат, затова вървят след останалите.
    {
      name: "documents",
      use: { ...devices["Desktop Chrome"] },
      testMatch: "documents.spec.ts",
      dependencies: ["chromium"],
    },
    // „Нов разговор“ (#180) изчиства главния чат, затова върви последен.
    {
      name: "new-chat",
      use: { ...devices["Desktop Chrome"] },
      testMatch: "new-chat.spec.ts",
      dependencies: ["documents"],
    },
  ],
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
      // Текстът от документите се вади без Docling.
      KOLEGA_EXTRACTOR: "fake",
      KOLEGA_DOCUMENTS_DIR: ".data/e2e-documents",
      // Тестовете делят един колега и викат входа за данните много пъти (#109).
      KOLEGA_PANEL_REQUESTS_PER_MINUTE: "100000",
    },
  },
});
