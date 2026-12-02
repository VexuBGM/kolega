/// <reference lib="dom" />
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { smokePort } from "../playwright.docker.config.ts";

// Един тест със стъпки срещу истинския образ: `docker compose up` на чиста машина,
// страницата, чатът с фалшив модел, PWA и данните след `down` и `up`.
// Работи в собствен проект на compose, за да не пипа истински данни на същата машина.

const root = fileURLToPath(new URL("..", import.meta.url));
const project = "kolega-smoke";
const envDir = mkdtempSync(join(tmpdir(), "kolega-smoke-"));
const envFile = join(envDir, ".env");

const question = "Защо небето е синьо?";
const answer = `Чух те: „${question}“. Аз съм фалшивият модел за проби и отговарям без истински AI.`;
const documentName = "proba.txt";
const documentText = "документ за проба";

function compose(...args: string[]): string {
  return execFileSync("docker", ["compose", "-p", project, "--env-file", envFile, ...args], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
    // Docling е голям образ и проверката не го ползва: не се тегли и не се пуска.
    env: { ...process.env, KOLEGA_ENV_FILE: envFile, KOLEGA_DOCLING_REPLICAS: "0" },
  });
}

const messages = (page: Page) => page.getByTestId("chat-message");

async function shown(page: Page) {
  return messages(page).evaluateAll((elements) =>
    elements.map((element) => [
      element.getAttribute("data-role"),
      element.querySelector('[data-testid="chat-message-text"]')?.textContent,
    ]),
  );
}

test.beforeAll(() => {
  // „Попълнен .env“: копие на .env.example с парола за базата и фалшивия модел вместо ключ.
  const example = readFileSync(join(root, ".env.example"), "utf8");
  writeFileSync(
    envFile,
    `${example}\nPOSTGRES_PASSWORD=proba\nPORT=${smokePort}\nKOLEGA_MODEL_KOLEGA=fake:echo\n`,
  );
  compose("down", "--volumes", "--remove-orphans");
});

test.afterAll(() => {
  try {
    console.log(compose("logs", "--no-color", "--tail", "100"));
    compose("down", "--volumes", "--remove-orphans");
  } finally {
    rmSync(envDir, { recursive: true, force: true });
  }
});

test("docker compose up дава работещо приложение, което пази данните", async ({
  page,
  context,
}) => {
  let intro = "";

  await test.step("образът се събира и `docker compose up` тръгва на чиста машина", () => {
    compose("build", "app");
    compose("up", "--detach", "--wait", "app", "db");
  });

  await test.step("приложението е на един порт, а базата не се вижда отвън", () => {
    expect(compose("port", "app", "3000").trim()).toBe(`127.0.0.1:${smokePort}`);
    const published = JSON.parse(compose("ps", "--format", "json", "db").split("\n")[0] ?? "{}");
    expect(
      (published.Publishers ?? []).filter((port: { PublishedPort: number }) => port.PublishedPort),
    ).toEqual([]);
  });

  await test.step("migrations са приложени в PostgreSQL", () => {
    const journal = JSON.parse(
      readFileSync(join(root, "apps/server/drizzle/meta/_journal.json"), "utf8"),
    ) as { entries: unknown[] };
    const applied = compose(
      "exec",
      "-T",
      "db",
      "psql",
      "-U",
      "kolega",
      "-d",
      "kolega",
      "-At",
      "-c",
      "select count(*) from drizzle.__drizzle_migrations",
    );
    expect(journal.entries.length).toBeGreaterThan(0);
    expect(Number(applied.trim())).toBe(journal.entries.length);
  });

  await test.step("страницата се отваря, сървърът и базата отговарят", async () => {
    await page.goto("/");

    await expect(page).toHaveTitle("KOLEGA");
    await expect(page.getByTestId("status-server")).toHaveText("Сървърът отговаря");
    await expect(page.getByTestId("status-database")).toHaveText("Базата отговаря");
    await expect(messages(page)).toHaveCount(1);
    intro = (await shown(page))[0]?.[1] ?? "";
    expect(intro).toContain("KOLEGA");
  });

  await test.step("чатът отговаря с фалшивия модел", async () => {
    await page.getByRole("textbox", { name: "Съобщение" }).fill(question);
    await page.getByRole("button", { name: "Изпрати" }).click();

    await expect(messages(page)).toHaveCount(3);
    await expect(messages(page).last()).not.toHaveAttribute("data-streaming");
    expect(await shown(page)).toEqual([
      ["assistant", intro],
      ["user", question],
      ["assistant", answer],
    ]);
  });

  await test.step("събраното приложение се инсталира: manifest, икони и service worker", async () => {
    const href = await page.locator('link[rel="manifest"]').getAttribute("href");
    const manifest = await (await page.request.get(href as string)).json();
    expect(manifest.name).toBe("KOLEGA");
    expect(manifest.display).toBe("standalone");
    for (const icon of manifest.icons as { src: string }[]) {
      expect((await page.request.get(icon.src)).status(), icon.src).toBe(200);
    }
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  });

  await test.step("без мрежа казва, че работи само онлайн", async () => {
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: "Няма връзка" })).toBeVisible();
    await expect(page.getByText("KOLEGA работи само онлайн.")).toBeVisible();

    await context.setOffline(false);
    await expect(page.getByRole("textbox", { name: "Съобщение" })).toBeVisible();
  });

  await test.step("в папката за документите може да се пише", () => {
    compose(
      "exec",
      "-T",
      "app",
      "sh",
      "-c",
      `printf '%s' '${documentText}' > "$KOLEGA_DOCUMENTS_DIR/${documentName}"`,
    );
  });

  await test.step("след `docker compose down` и `up` разговорът и документите са там", async () => {
    compose("down");
    await expect(page.request.get("/api/health")).rejects.toThrow();

    compose("up", "--detach", "--wait", "app", "db");
    await page.goto("/");

    await expect(messages(page)).toHaveCount(3);
    expect(await shown(page)).toEqual([
      ["assistant", intro],
      ["user", question],
      ["assistant", answer],
    ]);
    expect(
      compose("exec", "-T", "app", "sh", "-c", `cat "$KOLEGA_DOCUMENTS_DIR/${documentName}"`),
    ).toBe(documentText);
  });

  await test.step("панелът на колега се събира и работи в образа", async () => {
    // Образът тръгва без примерния колега: зарежда се тук, както го прави `pnpm dev`.
    compose(
      "exec",
      "-T",
      "app",
      "node",
      "--input-type=module",
      "-e",
      [
        'import { loadConfig } from "./src/config.ts";',
        'import { startServer } from "./src/server.ts";',
        "const server = await startServer({ ...loadConfig(process.env), port: 0 }, { sampleModule: true });",
        "await server.close();",
      ].join("\n"),
    );

    await page.goto("/");
    await page
      .getByRole("main")
      .getByRole("link", { name: /Треньор/ })
      .click();
    const frame = page.frameLocator('[data-testid="panel-frame"]');
    await expect(frame.getByRole("heading", { name: "Тренировки" })).toBeVisible();
    await expect(frame.getByTestId("total-count")).toHaveText(/^\d+$/);
  });
});
