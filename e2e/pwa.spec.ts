/// <reference lib="dom" />
import { expect, type Page, test } from "@playwright/test";

test.beforeEach(async ({ context }) => {
  // Страницата не бива да иска нищо извън тази машина.
  await context.route(
    (url) => url.hostname !== "localhost",
    (route) => {
      throw new Error(`Отказана заявка извън машината: ${route.request().url()}`);
    },
  );
});

type ManifestIcon = { src: string; sizes: string; type: string; purpose?: string };
type Manifest = {
  name: string;
  short_name: string;
  lang: string;
  start_url: string;
  scope: string;
  display: string;
  theme_color: string;
  background_color: string;
  icons: ManifestIcon[];
};

/** Ширината и височината са в първите байтове на всеки PNG (IHDR). */
function pngSize(body: Buffer): [number, number] {
  expect(body.subarray(1, 4).toString("latin1")).toBe("PNG");
  return [body.readUInt32BE(16), body.readUInt32BE(20)];
}

async function manifestOf(page: Page): Promise<Manifest> {
  const href = await page.locator('link[rel="manifest"]').getAttribute("href");
  expect(href).toBeTruthy();
  const response = await page.request.get(href as string);
  expect(response.status()).toBe(200);
  return (await response.json()) as Manifest;
}

/** Чака service worker-ът да поеме страницата. */
async function controlled(page: Page) {
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
}

test("приложението може да се инсталира: manifest, икони от логото и service worker", async ({
  page,
}) => {
  await page.goto("/");

  const manifest = await manifestOf(page);
  expect(manifest.name).toBe("KOLEGA");
  expect(manifest.short_name).toBe("KOLEGA");
  expect(manifest.lang).toBe("bg");
  expect(manifest.start_url).toBe("/");
  expect(manifest.scope).toBe("/");
  expect(manifest.display).toBe("standalone");
  // Цветовете на логото: фон и тема са кремавото от светлата тема.
  expect(manifest.background_color.toLowerCase()).toBe("#f5f0e6");
  expect(manifest.theme_color.toLowerCase()).toBe("#f5f0e6");

  // Chrome иска икона 192 и 512; телефоните режат иконата, затова има и „maskable“.
  const wanted = [
    { sizes: "192x192", purpose: "any" },
    { sizes: "512x512", purpose: "any" },
    { sizes: "512x512", purpose: "maskable" },
  ];
  for (const { sizes, purpose } of wanted) {
    const icon = manifest.icons.find(
      (candidate) => candidate.sizes === sizes && (candidate.purpose ?? "any") === purpose,
    );
    expect(icon, `${sizes} ${purpose}`).toBeDefined();
    expect(icon?.type).toBe("image/png");
    const response = await page.request.get(icon?.src as string);
    expect(response.status(), icon?.src).toBe(200);
    const side = Number(sizes.split("x")[0]);
    expect(pngSize(await response.body()), icon?.src).toEqual([side, side]);
  }

  // За iPhone: икона за началния екран.
  const appleIcon = await page.locator('link[rel="apple-touch-icon"]').getAttribute("href");
  const apple = await page.request.get(appleIcon as string);
  expect(pngSize(await apple.body())).toEqual([180, 180]);

  // Service worker-ът се записва за цялото приложение и става активен.
  const worker = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    return { scope: new URL(registration.scope).pathname, state: registration.active?.state };
  });
  expect(worker.scope).toBe("/");
  expect(["activating", "activated"]).toContain(worker.state);
  await controlled(page);
});

test("без мрежа казва ясно, че работи само онлайн", async ({ page, context }) => {
  await page.goto("/");
  await controlled(page);
  await expect(page.getByTestId("offline-banner")).toHaveCount(0);

  await test.step("отворено приложение: лента, която изчезва, щом мрежата се върне", async () => {
    await context.setOffline(true);
    await expect(page.getByTestId("offline-banner")).toHaveText(
      "Няма връзка. KOLEGA работи само онлайн.",
    );
    await context.setOffline(false);
    await expect(page.getByTestId("offline-banner")).toHaveCount(0);
  });

  await test.step("отваряне без мрежа: страница със същото съобщение, не грешка на браузъра", async () => {
    await context.setOffline(true);
    await page.reload();

    await expect(page.getByRole("heading", { level: 1, name: "Няма връзка" })).toBeVisible();
    await expect(page.getByText("KOLEGA работи само онлайн.")).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "bg");
    // Нищо от приложението не се показва от кеш: няма чат без мрежа.
    await expect(page.getByRole("textbox", { name: "Съобщение" })).toHaveCount(0);
  });

  await test.step("„Опитай пак“ без мрежа показва пак същата страница", async () => {
    const reloaded = page.waitForEvent("load");
    await page.getByRole("button", { name: "Опитай пак" }).click();
    await reloaded;

    await expect(page.getByRole("heading", { level: 1, name: "Няма връзка" })).toBeVisible();
  });

  await test.step("щом мрежата се върне, приложението се отваря само", async () => {
    await context.setOffline(false);

    await expect(page.getByRole("textbox", { name: "Съобщение" })).toBeVisible();
    await expect(page.getByTestId("status-server")).toHaveText("Сървърът отговаря");
  });
});
