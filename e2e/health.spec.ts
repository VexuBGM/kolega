import { expect, test } from "@playwright/test";

test.beforeEach(async ({ context }) => {
  // Страницата не бива да иска нищо извън тази машина.
  await context.route(
    (url) => url.hostname !== "localhost",
    (route) => {
      throw new Error(`Отказана заявка извън машината: ${route.request().url()}`);
    },
  );
});

test("страницата показва, че сървърът и базата отговарят", async ({ page }) => {
  const health = page.waitForResponse((response) => response.url().endsWith("/api/health"));
  await page.goto("/");

  await expect(page.getByTestId("status-server")).toHaveText("Сървърът отговаря");
  await expect(page.getByTestId("status-database")).toHaveText("Базата отговаря");

  const response = await health;
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ server: "ok", database: "ok" });
});

test("страницата е на български", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("lang", "bg");
  await expect(page).toHaveTitle("KOLEGA");
});
