/// <reference lib="dom" />
import { randomUUID } from "node:crypto";
import { type APIRequestContext, expect, type Page, test } from "@playwright/test";

/**
 * Историята на разговорите (#210), вариант А „В менюто“: под колегата в менюто са последните
 * му разговори, старият се отваря и в него се пише, а „Всички (N)“ води до пълния списък.
 * Тестът е в отделния чат на свой колега, за да не пречи на другите тестове.
 */

const phone = { width: 390, height: 844 };
const laptop = { width: 1280, height: 800 };
const SHOTS = "e2e/screenshots";

const specOf = (name: string) => `---
name: ${name}
description: Следи тренировките ти.
recordTypes:
  - name: тренировка
    fields:
      - { name: дата, type: date, required: true }
---

# Предназначение

- Да съм в по-добра форма.

# Инструкции

Помагай с тренировките.
`;

async function createColleague(request: APIRequestContext, name: string): Promise<string> {
  const response = await request.post("/api/modules", { data: { markdown: specOf(name) } });
  expect(response.status()).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

const messages = (page: Page) => page.getByTestId("chat-message");

async function say(page: Page, text: string) {
  const before = await messages(page).count();
  await page.getByRole("textbox", { name: "Съобщение" }).fill(text);
  await page.getByRole("button", { name: "Изпрати" }).click();
  await expect(messages(page)).toHaveCount(before + 2);
  await expect(messages(page).last()).toHaveAttribute("data-role", "assistant");
  await expect(messages(page).last()).not.toHaveAttribute("data-streaming", "true");
}

async function startNew(page: Page, chatPath: string) {
  await Promise.all([
    page.waitForResponse(
      (response) =>
        response.request().method() === "GET" && new URL(response.url()).pathname === chatPath,
    ),
    page.getByRole("button", { name: "Нов разговор" }).click(),
  ]);
  await expect(messages(page)).toHaveCount(0);
}

async function expectNoSidewaysScroll(page: Page) {
  const widths = await page.evaluate(() => ({
    page: document.documentElement.scrollWidth,
    view: window.innerWidth,
  }));
  expect(widths.page).toBeLessThanOrEqual(widths.view);
}

/** Отваря менюто: на лаптоп до съдържанието, на телефон като чекмедже. */
async function openMenu(page: Page) {
  const menu = page.getByRole("complementary", { name: "Меню" });
  if (!(await menu.isVisible())) {
    await page.getByRole("button", { name: "Отвори менюто" }).click();
  }
  await expect(menu).toBeVisible();
  return menu;
}

for (const size of [phone, laptop]) {
  test(`разговорите в менюто, стар разговор и пълният списък (${size.width} px)`, async ({
    page,
    request,
  }) => {
    await page.setViewportSize(size);
    const name = `Бегач ${randomUUID().slice(0, 6)}`;
    const moduleId = await createColleague(request, name);
    // Чатът на екрана на колегата е неговият (#212): там се започват и разговорите му.
    const screenPath = `/kolegi/${encodeURIComponent(moduleId)}`;
    const apiPath = `/api/chat/kolegi/${moduleId}`;
    const dock = page.getByTestId("chat-dock");

    await page.goto(`${screenPath}?chat`);
    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
    await expect(dock).toHaveAttribute("data-open", "true");
    await say(page, "Седмична тренировка за събота, моля");
    await startNew(page, apiPath);
    await say(page, "Бюджет за ноември");
    await startNew(page, apiPath);
    await say(page, "План за бягане до май");
    // Заглавието е от модела: първите думи на първото съобщение при фалшивия модел.
    await expect(dock.getByText("План за бягане до", { exact: true })).toBeVisible();
    await expectNoSidewaysScroll(page);
    await page.screenshot({ path: `${SHOTS}/212-ekran-kolega-${size.width}.png` });
    if (size.width < 1024) {
      // Лентата долу на телефон показва чата на колегата (#198, #212).
      await page.getByRole("button", { name: "Затвори чата" }).click();
      const bar = page.getByRole("button", { name: /Отвори чата/ });
      await expect(bar).toContainText(name);
      await expect(bar).toContainText("План за бягане до май");
      await page.screenshot({ path: `${SHOTS}/212-lenta-${size.width}.png` });
    }

    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await page.goto(screenPath);
      const menu = await openMenu(page);
      const toggle = menu.getByRole("button", { name: `Разговори с ${name}` });
      if ((await toggle.getAttribute("aria-expanded")) !== "true") {
        await toggle.click();
      }
      const list = menu.getByRole("list", { name: `Разговори с ${name}` });
      await expect(list.getByRole("link")).toHaveText([
        "План за бягане до",
        "Бюджет за ноември",
        "Седмична тренировка за събота",
        "Всички (3)",
      ]);
      // Текущият разговор е отбелязан.
      await expect(list.getByRole("link", { name: "План за бягане до" })).toHaveAttribute(
        "aria-current",
        "true",
      );
      await expectNoSidewaysScroll(page);
      await page.screenshot({ path: `${SHOTS}/210-menyu-${theme}-${size.width}.png` });

      await list.getByRole("link", { name: "Седмична тренировка за събота" }).click();
      await expect(page).toHaveURL(new RegExp(`${screenPath}\\?razgovor=\\d+$`));
      await expect(dock).toHaveAttribute("data-open", "true");
      const note = dock.getByRole("note");
      await expect(note).toContainText("Разговор от");
      await expect(dock.getByText("Седмична тренировка за събота", { exact: true })).toBeVisible();
      await expect(
        dock.getByText("Седмична тренировка за събота, моля", { exact: true }),
      ).toBeVisible();
      await expect(dock.getByText("План за бягане до май", { exact: true })).toHaveCount(0);
      await expectNoSidewaysScroll(page);
      await page.screenshot({ path: `${SHOTS}/210-star-${theme}-${size.width}.png` });
    }

    // В стар разговор се пише, а отговорът остава там.
    await say(page, "И още нещо за съботата");
    await page.reload();
    await expect(page.getByText("И още нещо за съботата", { exact: true })).toBeVisible();
    await expect(
      page.getByText("Седмична тренировка за събота, моля", { exact: true }),
    ).toBeVisible();

    // „Към днешния“ води към последния разговор, на екрана на колегата.
    await dock.getByRole("note").getByRole("link", { name: "Към днешния" }).click();
    await expect(page).toHaveURL(new RegExp(`${screenPath}$`));
    if (size.width < 1024) {
      // На телефон чатът е лист: отваря се от лентата долу.
      await page.getByRole("button", { name: /Отвори чата/ }).click();
    }
    await expect(dock.getByText("План за бягане до май", { exact: true })).toBeVisible();
    await expect(dock.getByRole("note")).toHaveCount(0);
    if (size.width < 1024) {
      await page.getByRole("button", { name: "Затвори чата" }).click();
    }

    // „Всички (3)“ води към пълния списък със заглавия и дати.
    await page.emulateMedia({ colorScheme: "light" });
    const menu = await openMenu(page);
    await menu
      .getByRole("list", { name: `Разговори с ${name}` })
      .getByRole("link", { name: "Всички (3)" })
      .click();
    await expect(page.getByRole("heading", { name: `Разговори с ${name}` })).toBeVisible();
    const rows = page.getByRole("main").getByRole("list").getByRole("link");
    await expect(rows).toHaveCount(3);
    // Старият разговор е най-горе: в него е писано последно.
    await expect(rows.first()).toContainText("Седмична тренировка за събота");
    await expect(page.getByRole("main").getByText("Сега")).toBeVisible();
    await expectNoSidewaysScroll(page);
    await page.screenshot({ path: `${SHOTS}/210-spisak-${size.width}.png` });
  });
}
