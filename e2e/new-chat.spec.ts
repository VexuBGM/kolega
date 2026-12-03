/// <reference lib="dom" />
import { randomUUID } from "node:crypto";
import { type APIRequestContext, expect, type Page, test } from "@playwright/test";

/**
 * „Нов разговор“ (#180) в истински браузър, с фалшивия модел. Тестът изчиства главния чат,
 * затова върви след всички останали (проектът `new-chat` в playwright.config.ts).
 */

const phone = { width: 390, height: 844 };
const laptop = { width: 1280, height: 800 };
const SHOTS = "e2e/screenshots";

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

async function createColleague(request: APIRequestContext, name: string): Promise<string> {
  const response = await request.post("/api/modules", { data: { markdown: specOf(name) } });
  expect(response.status()).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

async function tool(
  request: APIRequestContext,
  moduleId: string,
  name: string,
  args: Record<string, unknown>,
) {
  const response = await request.post(`/api/modules/${moduleId}/panel/tools`, {
    data: { name, arguments: args },
  });
  return (await response.json()) as {
    result?: { records?: { fields: Record<string, unknown> }[] };
  };
}

const messages = (page: Page) => page.getByTestId("chat-message");

async function say(page: Page, text: string) {
  await page.getByRole("textbox", { name: "Съобщение" }).fill(text);
  await page.getByRole("button", { name: "Изпрати" }).click();
  await expect(messages(page).last()).toHaveAttribute("data-role", "assistant");
  await expect(messages(page).last()).not.toHaveAttribute("data-streaming", "true");
}

/** Чака чатът да се зареди наново от сървъра след „Нов разговор“. */
function reloaded(page: Page, path: string) {
  return page.waitForResponse(
    (response) =>
      response.request().method() === "GET" && new URL(response.url()).pathname === path,
  );
}

async function expectNoSidewaysScroll(page: Page) {
  const widths = await page.evaluate(() => ({
    page: document.documentElement.scrollWidth,
    view: window.innerWidth,
  }));
  expect(widths.page).toBeLessThanOrEqual(widths.view);
}

for (const size of [phone, laptop]) {
  test(`чатът на колега започва наново, а записите остават (${size.width} px)`, async ({
    page,
    request,
  }) => {
    await page.setViewportSize(size);
    const name = unique("Финанси");
    const moduleId = await createColleague(request, name);
    await tool(request, moduleId, "records_add", {
      type: "разход",
      fields: { дата: "2026-12-02", сума: 12.5 },
    });
    const old = `Старо ${randomUUID().slice(0, 8)}`;

    await page.goto(`/kolegi/${encodeURIComponent(moduleId)}/chat`);
    await expect(page.getByRole("heading", { name: `Чат с ${name}` })).toBeVisible();
    await say(page, old);
    await expect(messages(page)).toHaveCount(2);
    await page.screenshot({ path: `${SHOTS}/180-kolega-predi-${size.width}.png` });

    const button = page.getByRole("button", { name: "Нов разговор" });
    await expect(button).toBeVisible();
    await expect(button).toBeInViewport();
    await Promise.all([reloaded(page, `/api/chat/kolegi/${moduleId}`), button.click()]);
    await expect(page.getByText("Зареждам разговора…")).toHaveCount(0);
    await expect(messages(page)).toHaveCount(0);
    await expectNoSidewaysScroll(page);
    await page.screenshot({ path: `${SHOTS}/180-kolega-sled-${size.width}.png` });

    // Остава празен и след презареждане, а новото съобщение е само.
    await page.reload();
    await expect(page.getByRole("heading", { name: `Чат с ${name}` })).toBeVisible();
    await expect(messages(page)).toHaveCount(0);
    await say(page, "Ново начало.");
    await expect(messages(page)).toHaveCount(2);
    await expect(page.getByText(old)).toHaveCount(0);

    // Записът от стария разговор е на място.
    const listed = await tool(request, moduleId, "records_list", { type: "разход" });
    expect(listed.result?.records?.map((record) => record.fields.сума)).toEqual([12.5]);
  });
}

// Главният чат е общ за тестовете: тези вървят един след друг.
test.describe
  .serial("главният чат", () => {
    test("главният чат с KOLEGA започва наново (390 и 1280 px)", async ({ page }) => {
      await page.setViewportSize(phone);
      await page.goto("/");
      await page.getByRole("button", { name: "Отвори чата" }).click();
      const dock = page.getByTestId("chat-dock");
      await expect(dock).toHaveAttribute("data-open", "true");
      const old = `Старо ${randomUUID().slice(0, 8)}`;
      await say(page, old);
      await expect(dock.getByText(old, { exact: true })).toBeVisible();

      const button = dock.getByRole("button", { name: "Нов разговор" });
      await expect(button).toBeInViewport();
      await Promise.all([reloaded(page, "/api/chat"), button.click()]);
      await expect(dock.getByText("Зареждам разговора…")).toHaveCount(0);
      await expect(dock.getByTestId("chat-message")).toHaveCount(0);
      await expectNoSidewaysScroll(page);
      await page.screenshot({ path: `${SHOTS}/180-kolega-glaven-390.png` });

      // Лентата долу вече не показва старото съобщение.
      await page.getByRole("button", { name: "Затвори чата" }).click();
      await expect(page.getByRole("button", { name: "Отвори чата" })).not.toContainText(old);

      await page.setViewportSize(laptop);
      await page.reload();
      await expect(dock.getByRole("button", { name: "Нов разговор" })).toBeVisible();
      await expect(dock.getByTestId("chat-message")).toHaveCount(0);
      await say(page, "Здрасти отново.");
      await expect(dock.getByTestId("chat-message")).toHaveCount(2);
      await expect(page.getByText(old)).toHaveCount(0);
      await page.screenshot({ path: `${SHOTS}/180-kolega-glaven-1280.png` });
    });

    test("документ на колега в кошчето: KOLEGA пита на кой друг колега да го даде (#189)", async ({
      page,
      request,
    }) => {
      const gone = unique("Стар");
      const other = unique("Нов");
      const goneId = await createColleague(request, gone);
      await createColleague(request, other);
      const upload = (text: string) =>
        request.post("/api/documents", {
          multipart: {
            file: { name: "spisak.txt", mimeType: "text/plain", buffer: Buffer.from(text) },
            colleagueId: goneId,
          },
        });
      expect((await upload("Стар списък.")).status()).toBe(201);
      await expect.poll(() => statuses(request, goneId)).toEqual(["ready"]);
      expect((await upload("Нов списък.")).status()).toBe(201);
      const trashed = await request.post("/api/trash", { data: { moduleId: goneId } });
      expect(trashed.status()).toBe(204);

      for (const size of [phone, laptop]) {
        await page.setViewportSize(size);
        await page.goto("/");
        const dock = page.getByTestId("chat-dock");
        if (size === phone) {
          await page.getByRole("button", { name: "Отвори чата" }).click();
        }
        await expect(dock.getByText("Зареждам разговора…")).toHaveCount(0);
        if (size === phone) {
          await Promise.all([
            reloaded(page, "/api/chat"),
            dock.getByRole("button", { name: "Нов разговор" }).click(),
          ]);
          await expect(dock.getByText("Зареждам разговора…")).toHaveCount(0);
        }
        await expect(dock.getByTestId("chat-message").last()).toContainText(
          "На кой колега да дам „spisak.txt“?",
        );
        await expect(dock.getByRole("button", { name: other })).toBeVisible();
        await expect(dock.getByRole("button", { name: gone })).toHaveCount(0);
        await expectNoSidewaysScroll(page);
        await page.screenshot({ path: `${SHOTS}/189-kolega-v-koshcheto-${size.width}.png` });
      }

      await page.getByTestId("chat-dock").getByRole("button", { name: other }).click();
      await expect(
        page.getByTestId("chat-dock").getByText("Получих „spisak.txt“", { exact: false }),
      ).toBeVisible();
    });
  });

for (const size of [phone, laptop]) {
  test(`чакащото предложение минава в новия разговор и се приема (#181, ${size.width} px)`, async ({
    page,
    request,
  }) => {
    await page.setViewportSize(size);
    const from = unique("Сметки");
    const to = unique("Разходи");
    const fromId = await createColleague(request, from);
    const toId = await createColleague(request, to);
    const proposal = { colleague: to, type: "разход", fields: { дата: "2026-12-02", сума: 7 } };

    await page.goto(`/kolegi/${encodeURIComponent(fromId)}/chat`);
    await expect(page.getByRole("heading", { name: `Чат с ${from}` })).toBeVisible();
    await say(page, `[предложи] ${JSON.stringify(proposal)}`);
    await expect(page.getByRole("button", { name: "Приеми" })).toBeVisible();

    await Promise.all([
      reloaded(page, `/api/chat/kolegi/${fromId}`),
      page.getByRole("button", { name: "Нов разговор" }).click(),
    ]);
    await expect(page.getByText("Зареждам разговора…")).toHaveCount(0);
    await expect(messages(page)).toHaveCount(1);
    await expect(messages(page).first()).toContainText("Това предложение още чака решението ти.");
    await expect(page.getByText("[предложи]")).toHaveCount(0);
    await expectNoSidewaysScroll(page);
    await page.screenshot({ path: `${SHOTS}/181-predlozhenie-sled-${size.width}.png` });

    await page.getByRole("button", { name: "Приеми" }).click();
    await expect(page.getByRole("button", { name: "Приеми" })).toHaveCount(0);
    const listed = await tool(request, toId, "records_list", { type: "разход" });
    expect(listed.result?.records?.map((record) => record.fields.сума)).toEqual([7]);
  });
}

async function uploadTo(
  request: APIRequestContext,
  moduleId: string,
  text: string,
  name = "plan.txt",
) {
  const response = await request.post("/api/documents", {
    multipart: {
      file: { name, mimeType: "text/plain", buffer: Buffer.from(text) },
      chat: moduleId,
    },
  });
  expect(response.status()).toBe(201);
}

for (const size of [phone, laptop]) {
  test(`въпросът за чакащ документ се задава пак в новия разговор (#182, ${size.width} px)`, async ({
    page,
    request,
  }) => {
    await page.setViewportSize(size);
    const name = unique("Треньор");
    const moduleId = await createColleague(request, name);
    await uploadTo(request, moduleId, "Стар план за бягане.");
    await expect
      .poll(async () => {
        const response = await request.get(`/api/documents?colleague=${moduleId}`);
        return ((await response.json()) as { documents: { status: string }[] }).documents.map(
          (document) => document.status,
        );
      })
      .toEqual(["ready"]);
    await uploadTo(request, moduleId, "Нов план за бягане.");

    await page.goto(`/kolegi/${encodeURIComponent(moduleId)}/chat`);
    await expect(page.getByRole("button", { name: "Остави стария" })).toBeVisible();
    await Promise.all([
      reloaded(page, `/api/chat/kolegi/${moduleId}`),
      page.getByRole("button", { name: "Нов разговор" }).click(),
    ]);
    await expect(page.getByText("Зареждам разговора…")).toHaveCount(0);
    await expect(messages(page)).toHaveCount(1);
    await expect(messages(page).first()).toContainText("Вече имам документ „plan.txt“.");
    await expectNoSidewaysScroll(page);
    await page.screenshot({ path: `${SHOTS}/182-dokument-sled-${size.width}.png` });

    await page.getByRole("button", { name: "Остави стария" }).click();
    await expect(page.getByText("Добре, оставям стария „plan.txt“.")).toBeVisible();
  });
}

async function statuses(request: APIRequestContext, moduleId: string) {
  const response = await request.get(`/api/documents?colleague=${moduleId}`);
  return ((await response.json()) as { documents: { status: string }[] }).documents.map(
    (document) => document.status,
  );
}

for (const size of [phone, laptop]) {
  test(`след отговор за един документ колегата пита веднага за следващия (#188, ${size.width} px)`, async ({
    page,
    request,
  }) => {
    await page.setViewportSize(size);
    const name = unique("Треньор");
    const moduleId = await createColleague(request, name);
    await uploadTo(request, moduleId, "Стар план.", "plan.txt");
    await uploadTo(request, moduleId, "Стари бележки.", "belezhki.txt");
    await expect.poll(() => statuses(request, moduleId)).toEqual(["ready", "ready"]);
    await uploadTo(request, moduleId, "Нов план.", "plan.txt");
    await uploadTo(request, moduleId, "Нови бележки.", "belezhki.txt");

    await page.goto(`/kolegi/${encodeURIComponent(moduleId)}/chat`);
    await expect(messages(page).last()).toContainText("„belezhki.txt“");
    await page.getByRole("button", { name: "Остави стария" }).click();

    await expect(page.getByText("Добре, оставям стария „belezhki.txt“.")).toBeVisible();
    await expect(messages(page).last()).toContainText("Вече имам документ „plan.txt“.");
    await expect(page.getByRole("button", { name: "Остави стария" })).toBeVisible();
    await expectNoSidewaysScroll(page);
    await page.screenshot({ path: `${SHOTS}/188-sledvasht-dokument-${size.width}.png` });
  });
}
