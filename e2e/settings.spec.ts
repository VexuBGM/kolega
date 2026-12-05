/// <reference lib="dom" />
import { randomUUID } from "node:crypto";
import { type APIRequestContext, expect, type Page, test } from "@playwright/test";

/**
 * Настройките от #67 в истински браузър: изтриване на колега с потвърждение, връщане
 * от кошчето и отделният чат на колегата. Базата е обща за всички тестове, затова всеки
 * тест работи със свой колега с неповторимо име и не пише в главния чат.
 */

const unique = (label: string) => `${label} ${randomUUID().slice(0, 8)}`;

const specOf = (name: string) => `---
name: ${name}
description: Пази сметка на разходите ти.
recordTypes:
  - name: разход
    fields:
      - { name: дата, type: date, required: true }
      - { name: сума, type: number, required: true }
---

# Предназначение

- Да знам за какво харча.

# Инструкции

Когато потребителят каже, че е платил нещо, запиши разхода в левове.
`;

type ToolReply = { ok: boolean; result?: { records?: { fields: Record<string, unknown> }[] } };

async function createColleague(request: APIRequestContext, name: string): Promise<string> {
  const response = await request.post("/api/modules", { data: { markdown: specOf(name) } });
  expect(response.status()).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

async function callTool(
  request: APIRequestContext,
  moduleId: string,
  name: string,
  args: Record<string, unknown>,
): Promise<ToolReply> {
  const response = await request.post(`/api/modules/${moduleId}/panel/tools`, {
    data: { name, arguments: args },
  });
  return (await response.json()) as ToolReply;
}

async function colleagueNames(request: APIRequestContext): Promise<string[]> {
  const { modules } = (await (await request.get("/api/modules")).json()) as {
    modules: { name: string }[];
  };
  return modules.map((module) => module.name);
}

const colleagueLink = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Колеги" }).getByRole("link", { name, exact: true });

test("изтривам колега с потвърждение и го връщам от кошчето с данните му", async ({
  page,
  request,
}) => {
  const name = unique("Финанси");
  const moduleId = await createColleague(request, name);
  const added = await callTool(request, moduleId, "records_add", {
    type: "разход",
    fields: { дата: "2026-12-01", сума: 12.5 },
  });
  expect(added.ok).toBe(true);

  await test.step("изтривам го от настройките след потвърждение", async () => {
    await page.goto("/");
    // Колегите и настройките са в менюто (#172). Отвореното меню се помни.
    await page.getByRole("button", { name: "Отвори менюто" }).click();
    await expect(colleagueLink(page, name)).toBeVisible();
    await page.getByRole("link", { name: "Настройки" }).click();

    await page.getByRole("button", { name: `Изтрий ${name}` }).click();
    const dialog = page.getByRole("alertdialog", { name: `Изтрий ${name}` });
    await expect(dialog).toContainText("Отива в кошчето");
    await dialog.getByRole("button", { name: "Да, изтрий" }).click();

    const trash = page.getByRole("region", { name: "Кошче" });
    await expect(trash.getByText(name)).toBeVisible();
    await expect(trash).toContainText("Трие се завинаги на");
    await expect(page.getByRole("button", { name: `Изтрий ${name}` })).toHaveCount(0);
  });

  await test.step("изчезва от каталога", async () => {
    expect(await colleagueNames(request)).not.toContain(name);
    await page.goto("/");
    await expect(page.getByRole("textbox", { name: "Съобщение" })).toBeVisible();
    await expect(colleagueLink(page, name)).toHaveCount(0);
  });

  await test.step("връщам го от кошчето и данните му са на място", async () => {
    await page.goto("/nastroiki");
    await page.getByRole("button", { name: `Върни ${name}` }).click();
    await expect(page.getByRole("button", { name: `Изтрий ${name}` })).toBeVisible();
    await expect(page.getByRole("region", { name: "Кошче" }).getByText(name)).toHaveCount(0);

    expect(await colleagueNames(request)).toContain(name);
    const listed = await callTool(request, moduleId, "records_list", { type: "разход" });
    expect(listed.result?.records?.map((record) => record.fields.сума)).toEqual([12.5]);
    await page.goto("/");
    await expect(colleagueLink(page, name)).toBeVisible();
  });
});

test("отварям чата на колегата по адреса му: съобщенията са отделни", async ({ page, request }) => {
  const name = unique("Организатор");
  const moduleId = await createColleague(request, name);
  const text = `Само за теб ${randomUUID().slice(0, 8)}`;

  // Входът към отделния чат е в менюто, под името на колегата (#172): разгъва се със стрелката (#210).
  await page.goto("/");
  await page.getByRole("button", { name: "Отвори менюто" }).click();
  await page
    .getByRole("navigation", { name: "Колеги" })
    .getByRole("button", { name: `Разговори с ${name}`, exact: true })
    .click();
  await colleagueLink(page, `Чат с ${name}`).click();
  // Чатът е на екрана на колегата и е неговият (#212).
  await expect(page).toHaveURL(`/kolegi/${encodeURIComponent(moduleId)}`);
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();

  await page.getByRole("textbox", { name: "Съобщение" }).fill(text);
  await page.getByRole("button", { name: "Изпрати" }).click();
  const shown = page.getByTestId("chat-dock").getByTestId("chat-message");
  await expect(shown).toHaveCount(2);
  await expect(shown.last()).toHaveAttribute("data-role", "assistant");
  await expect(shown.last()).toContainText(name);

  // Главният чат не вижда това съобщение.
  const main = (await (await request.get("/api/chat")).json()) as { messages: { text: string }[] };
  expect(main.messages.map((message) => message.text)).not.toContain(text);
  await page.reload();
  await expect(shown.first()).toContainText(text);
});

for (const size of [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
]) {
  test(`настройките имат менюто вляво като другите екрани (${size.width} px)`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto("/nastroiki");
    await expect(page.getByRole("heading", { level: 1, name: "Настройки" })).toBeVisible();
    // Горната лента с линк назад я няма.
    await expect(page.getByRole("link", { name: "Към чата" })).toHaveCount(0);

    await page.getByRole("button", { name: "Отвори менюто" }).click();
    const menu = page.getByRole("complementary", { name: "Меню" });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("link", { name: "Настройки" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    // Менюто на телефон излиза с кратка анимация.
    await page.waitForTimeout(500);
    await page.screenshot({ path: `e2e/screenshots/179-nastroiki-${size.width}.png` });

    await menu.getByRole("link", { name: "KOLEGA", exact: true }).click();
    await expect(page).toHaveURL(/\/$/);
  });
}
