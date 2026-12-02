/// <reference lib="dom" />
import { expect, type Frame, type Page, test } from "@playwright/test";

/**
 * Страницата с всички блокове на панела (`/katalog`): всеки блок се вижда в
 * изолираната среда на панела, под CSP `default-src 'none'`, без да я нарушава.
 */

const BLOCKS = [
  "list",
  "table",
  "number-card",
  "line-chart",
  "bar-chart",
  "progress",
  "calendar",
  "button",
  "form",
];

/** Отваря страницата и връща рамката на панела и нарушенията на CSP, докато трае тестът. */
async function openCatalog(page: Page): Promise<{ frame: Frame; violations: string[] }> {
  const violations: string[] = [];
  page.on("console", (message) => {
    if (/Content Security Policy|Refused to/i.test(message.text())) {
      violations.push(message.text());
    }
  });
  const panel = page.waitForResponse((response) =>
    new URL(response.url()).pathname.startsWith("/api/panel-catalog"),
  );
  await page.goto("/katalog");
  const csp = (await panel).headers()["content-security-policy"] ?? "";
  expect(csp).toContain("default-src 'none'");

  const element = await page.getByTestId("panel-frame").elementHandle();
  const frame = await element?.contentFrame();
  if (!frame) {
    throw new Error("Страницата с блоковете няма рамка.");
  }
  await expect(frame.locator("[data-block]").first()).toBeVisible();
  return { frame, violations };
}

for (const width of [390, 1280]) {
  test(`${width} px: всички блокове се виждат под CSP без мрежа`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    const { frame, violations } = await openCatalog(page);

    for (const block of BLOCKS) {
      await expect(frame.locator(`[data-block="${block}"]`).first(), block).toBeVisible();
    }
    // Графиките са нарисувани: SVG-то има стълбове и линия.
    await expect(frame.locator('[data-block="bar-chart"] rect').first()).toBeVisible();
    await expect(frame.locator('[data-block="line-chart"] polyline').first()).toBeVisible();

    const overflow = await frame.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    expect(violations).toEqual([]);

    await page.screenshot({ path: testInfo.outputPath(`katalog-${width}.png`) });
  });
}

test("формата от каталога записва през общия вход и списъкът го показва", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const { frame, violations } = await openCatalog(page);

  const form = frame.locator('[data-block="form"]').first();
  await form.getByLabel("Бележка").fill("Купи маратонки");
  await form.getByRole("button", { name: "Запиши" }).click();
  await expect(frame.getByTestId("saved-notes")).toContainText("Купи маратонки");
  expect(violations).toEqual([]);
});
