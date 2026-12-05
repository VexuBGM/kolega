/// <reference lib="dom" />
import { expect, type Frame, type Page, test } from "@playwright/test";

// Подредбата „Таблото отпред“ (#72). Тук чатът само се отваря и затваря: нищо не се праща,
// за да не пречи на e2e/chat.spec.ts, който говори със същия разговор.

const phone = { width: 390, height: 844 };
const laptop = { width: 1280, height: 800 };

type Module = { id: string; name: string };

async function colleagues(page: Page): Promise<Module[]> {
  const response = await page.request.get("/api/modules");
  return ((await response.json()) as { modules: Module[] }).modules;
}

async function trainer(page: Page): Promise<Module> {
  const found = (await colleagues(page)).find((module) => module.name === "Треньор");
  if (!found) {
    throw new Error("Няма Треньор в примерните колеги.");
  }
  return found;
}

/** Отваря Треньора от картата му на началния екран и връща рамката на панела. */
async function openTrainer(page: Page): Promise<Frame> {
  await page.goto("/");
  await page
    .getByRole("list", { name: "Колеги" })
    .getByRole("link", { name: /Треньор/ })
    .click();
  await expect(page).toHaveURL(`/kolegi/${(await trainer(page)).id}`);
  const element = await page.getByTestId("panel-frame").elementHandle();
  const frame = await element?.contentFrame();
  if (!frame) {
    throw new Error("Панелът няма рамка.");
  }
  await expect(frame.getByRole("heading", { name: "Тренировки" })).toBeVisible();
  return frame;
}

async function box(page: Page, testId: string) {
  const found = await page.getByTestId(testId).boundingBox();
  if (!found) {
    throw new Error(`Не се вижда: ${testId}`);
  }
  return found;
}

async function expectNoSidewaysScroll(page: Page) {
  const widths = await page.evaluate(() => ({
    page: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
    view: window.innerWidth,
  }));
  expect(widths.page).toBeLessThanOrEqual(widths.view);
  expect(widths.body).toBeLessThanOrEqual(widths.view);
}

const bar = (page: Page) => page.getByRole("button", { name: "Отвори чата" });
const chatInput = (page: Page) => page.getByRole("textbox", { name: "Съобщение" });

/** В заглавната лента на колегата няма горен бутон „Чат“ (#149). */
async function expectNoTopChatButton(page: Page) {
  const header = page
    .locator("header")
    .filter({ has: page.getByRole("heading", { level: 1, name: "Треньор" }) });
  await expect(header).toBeVisible();
  await expect(header.getByRole("link", { name: /Чат|Отвори чата с/ })).toHaveCount(0);
  await expect(header.getByRole("button", { name: /Чат|Отвори чата/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Отвори чата с/ })).toHaveCount(0);
  await expect(header.locator('a[href$="/chat"]')).toHaveCount(0);
}

const menu = (page: Page) => page.getByRole("complementary", { name: "Меню" });
const openMenu = (page: Page) => page.getByRole("button", { name: "Отвори менюто" });
const closeMenu = (page: Page) => page.getByRole("button", { name: "Затвори менюто" });
const menuLink = (page: Page, name: string) => menu(page).getByRole("link", { name, exact: true });

/**
 * Чатът на колегата от менюто (#210, #212): стрелката разгъва разговорите му, а първият ред
 * (последният разговор или „Чат с …“, докато няма разговори) води на екрана му с неговия чат.
 */
async function colleagueChatLink(page: Page, name: string) {
  const toggle = menu(page).getByRole("button", { name: `Разговори с ${name}`, exact: true });
  if ((await toggle.getAttribute("aria-expanded")) !== "true") {
    await toggle.click();
  }
  return menu(page)
    .getByRole("list", { name: `Разговори с ${name}`, exact: true })
    .getByRole("link")
    .first();
}

test.describe("390 px", () => {
  test.use({ viewport: phone });

  test("панелът е на цял екран, а долу е лента с последното съобщение", async ({ page }) => {
    await openTrainer(page);

    const panel = await box(page, "panel-frame");
    expect(panel.x).toBe(0);
    expect(panel.width).toBe(phone.width);
    const strip = await bar(page).boundingBox();
    // Панелът стига до лентата: между тях е само отстоянието около нея.
    const gap = (strip?.y ?? 0) - (panel.y + panel.height);
    expect(gap).toBeGreaterThanOrEqual(0);
    expect(gap).toBeLessThanOrEqual(12);
    expect((strip?.y ?? 0) + (strip?.height ?? 0)).toBeLessThanOrEqual(phone.height);
    // Лентата показва автора и текста на последното съобщение, не „Зареждам“.
    await expect(bar(page)).toContainText(/KOLEGA|Треньор|Ти/);
    await expect(bar(page)).not.toContainText("Зареждам");
    // Самият чат още не е на екрана.
    await expect(chatInput(page)).toBeHidden();
    await expectNoSidewaysScroll(page);
  });

  test("лентата вдига чата като лист, а след затваряне панелът е на същото място", async ({
    page,
  }) => {
    // Нисък екран, за да има какво да се превърта в панела.
    const height = 400;
    await page.setViewportSize({ width: phone.width, height });
    const frame = await openTrainer(page);
    // Превърта се това, което се превърта в панела.
    const scrollTop = () =>
      frame.evaluate(() => (document.scrollingElement?.scrollTop ?? 0) + document.body.scrollTop);
    const scrolled = await frame.evaluate(() => {
      document.scrollingElement?.scrollTo(0, 120);
      document.body.scrollTo(0, 120);
      return (document.scrollingElement?.scrollTop ?? 0) + document.body.scrollTop;
    });
    expect(scrolled).toBeGreaterThan(0);

    await bar(page).click();
    await expect(chatInput(page)).toBeVisible();
    const sheet = await box(page, "chat-dock");
    // Листът не покрива целия екран: горе се вижда панелът.
    expect(sheet.y).toBeGreaterThan(0);
    expect(sheet.height).toBeLessThan(height);
    expect(sheet.height).toBeGreaterThan(height * 0.8);
    await expectNoSidewaysScroll(page);

    await page.getByRole("button", { name: "Затвори чата" }).click();
    await expect(chatInput(page)).toBeHidden();
    expect(await scrollTop()).toBe(scrolled);
    await expect(page).toHaveURL(/\/kolegi\//);

    // И с Escape.
    await bar(page).click();
    await expect(chatInput(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(chatInput(page)).toBeHidden();
    expect(await scrollTop()).toBe(scrolled);
  });

  test("„Назад“ затваря отворения чат и остава на екрана на колегата (#199)", async ({ page }) => {
    await openTrainer(page);
    const url = page.url();

    await bar(page).click();
    await expect(chatInput(page)).toBeVisible();
    await page.goBack();
    await expect(chatInput(page)).toBeHidden();
    await expect(page).toHaveURL(url);
    await expect(page.getByTestId("panel-frame")).toBeVisible();

    // Затварянето с бутона не оставя излишна стъпка: следващото „Назад“ излиза от екрана.
    await bar(page).click();
    await page.getByRole("button", { name: "Затвори чата" }).click();
    await expect(chatInput(page)).toBeHidden();
    await expect(page).toHaveURL(url);
    await page.goBack();
    await expect(page).not.toHaveURL(url);
  });

  test("в заглавната лента на колегата няма бутон „Чат“", async ({ page }) => {
    await openTrainer(page);
    await expectNoTopChatButton(page);
  });

  test("менюто излиза отляво и води до KOLEGA и до отделния чат на колегата (#172)", async ({
    page,
  }, testInfo) => {
    await openTrainer(page);
    await expect(menu(page)).toBeHidden();
    await openMenu(page).click();
    await expect(menu(page)).toBeVisible();
    // Листът се плъзга отляво: чакаме да спре.
    await expect.poll(async () => (await box(page, "menu")).x).toBe(0);
    expect((await box(page, "menu")).width).toBeLessThan(phone.width);
    await expect(menuLink(page, "Треньор")).toHaveAttribute("aria-current", "page");
    await expectNoSidewaysScroll(page);
    await page.screenshot({ path: testInfo.outputPath("menu-390.png") });

    // Затваря се с иконката, с Escape и с докосване извън него.
    await closeMenu(page).click();
    await expect(menu(page)).toBeHidden();
    await openMenu(page).click();
    await page.keyboard.press("Escape");
    await expect(menu(page)).toBeHidden();
    await openMenu(page).click();
    await page.getByTestId("menu-scrim").click({ position: { x: phone.width - 10, y: 400 } });
    await expect(menu(page)).toBeHidden();

    await openMenu(page).click();
    await (await colleagueChatLink(page, "Треньор")).click();
    await expect(page).toHaveURL(/\/kolegi\/[^/?]+(\?razgovor=\d+)?$/);
    // Чатът на екрана е на Треньора (#212).
    await expect(page.getByTestId("chat-dock").getByText("Треньор").first()).toBeAttached();
    // Отвореният чат на телефон е лист: затваря се, преди да се отвори менюто.
    if ((await page.getByTestId("chat-dock").getAttribute("data-open")) === "true") {
      await page.keyboard.press("Escape");
    }

    await openMenu(page).click();
    await menuLink(page, "KOLEGA").click();
    await expect(page).toHaveURL("/");
    await expect(page.getByRole("heading", { level: 1, name: "Здравей" })).toBeVisible();
  });

  test("началният екран: карта за всеки колега и „Нов колега“, без нищо извън екрана", async ({
    page,
  }) => {
    await page.goto("/");
    const cards = page.getByRole("list", { name: "Колеги" });
    for (const module of await colleagues(page)) {
      await expect(cards.getByRole("link", { name: new RegExp(module.name) })).toHaveAttribute(
        "href",
        `/kolegi/${encodeURIComponent(module.id)}`,
      );
    }
    await expect(cards.getByRole("button", { name: /Нов колега/ })).toBeVisible();
    // Чатът с KOLEGA е на същото място като при колегите: лента долу.
    await expect(bar(page)).toContainText("KOLEGA");
    await expect(bar(page)).not.toContainText("Зареждам");
    await expectNoSidewaysScroll(page);

    await cards.getByRole("button", { name: /Нов колега/ }).click();
    await expect(chatInput(page)).toBeFocused();
    await expectNoSidewaysScroll(page);
  });
});

test.describe("1280 px", () => {
  test.use({ viewport: laptop });

  test("панелът е в средата, а чатът вдясно", async ({ page }) => {
    await openTrainer(page);
    // Менюто започва затворено, за да има панелът цялата ширина (#172).
    await expect(menu(page)).toBeHidden();
    const panel = await box(page, "panel-frame");
    const dock = await box(page, "chat-dock");
    expect(panel.x).toBe(0);
    expect(dock.x).toBe(panel.x + panel.width);
    expect(dock.x + dock.width).toBe(laptop.width);
    await expect(chatInput(page)).toBeVisible();
    await expect(bar(page)).toBeHidden();
  });

  test("ширината на чата се влачи между 300 и 640 px и се помни", async ({ page }) => {
    await openTrainer(page);
    const grip = await box(page, "chat-resize");
    const x = grip.x + grip.width / 2;
    const y = grip.y + grip.height / 2;
    const width = async () => (await box(page, "chat-dock")).width;
    const before = await width();

    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 100, y, { steps: 5 });
    await expect.poll(width).toBe(before + 100);
    await page.mouse.move(x - 900, y, { steps: 5 });
    await expect.poll(width).toBe(640);
    await page.mouse.move(x + 900, y, { steps: 5 });
    await expect.poll(width).toBe(300);
    await page.mouse.move(x - 120, y, { steps: 5 });
    await page.mouse.up();
    await expect.poll(width).toBe(before + 120);

    // Панелът взима останалото.
    expect((await box(page, "panel-frame")).width).toBe(laptop.width - before - 120);

    await page.reload();
    await expect(page.getByTestId("panel-frame")).toBeVisible();
    await expect.poll(width).toBe(before + 120);
  });

  test("в заглавната лента на колегата няма бутон „Чат“", async ({ page }) => {
    await openTrainer(page);
    await expectNoTopChatButton(page);
  });

  test("менюто се отваря и затваря с иконката и помни избора (#172)", async ({
    page,
  }, testInfo) => {
    await openTrainer(page);
    await expect(menu(page)).toBeHidden();
    await expect(openMenu(page)).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("menu-1280-closed.png") });

    await openMenu(page).click();
    await expect(menu(page)).toBeVisible();
    // Докато менюто е отворено, иконката за отваряне я няма.
    await expect(openMenu(page)).toBeHidden();
    const side = await box(page, "menu");
    expect(side.x).toBe(0);
    expect((await box(page, "panel-frame")).x).toBe(side.width);
    await page.screenshot({ path: testInfo.outputPath("menu-1280.png") });

    await page.reload();
    await expect(page.getByTestId("panel-frame")).toBeVisible();
    await expect(menu(page)).toBeVisible();

    await (await colleagueChatLink(page, "Треньор")).click();
    await expect(page).toHaveURL(/\/kolegi\/[^/?]+(\?razgovor=\d+)?$/);
    await expect(page.getByTestId("chat-dock")).toContainText("Треньор");
    // Отвореният разговор е отбелязан. Без разговори редът „Чат с Треньор“ не е разговор.
    const current = await colleagueChatLink(page, "Треньор");
    if ((await current.textContent()) !== "Чат с Треньор") {
      await expect(current).toHaveAttribute("aria-current", "true");
    }
    await menuLink(page, "KOLEGA").click();
    await expect(page).toHaveURL("/");

    await closeMenu(page).click();
    await expect(menu(page)).toBeHidden();
    await page.reload();
    await expect(menu(page)).toBeHidden();
  });

  test("началният екран: карти в средата, чат с KOLEGA вдясно, колегите в менюто", async ({
    page,
  }) => {
    await page.goto("/");
    await openMenu(page).click();
    await expect(menuLink(page, "Треньор")).toBeVisible();
    await expect(menu(page).getByRole("img", { name: "KOLEGA" })).toBeVisible();
    await expect(menuLink(page, "KOLEGA")).toHaveAttribute("aria-current", "page");
    const cards = page.getByRole("list", { name: "Колеги" });
    await expect(cards.getByRole("button", { name: /Нов колега/ })).toBeVisible();
    const dock = await box(page, "chat-dock");
    expect(dock.x + dock.width).toBe(laptop.width);
    await expect(chatInput(page)).toBeVisible();

    await cards.getByRole("link", { name: /Треньор/ }).click();
    await expect(page).toHaveURL(`/kolegi/${(await trainer(page)).id}`);
    await expect(menuLink(page, "Треньор")).toHaveAttribute("aria-current", "page");
  });
});
