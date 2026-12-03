/// <reference lib="dom" />
import { expect, type Page, test } from "@playwright/test";
import {
  COLOR_TABLE,
  contrastRatio,
  hexToRgb,
  MIN_CONTRAST,
  TEXT_TABLE,
  type Theme,
} from "../tests/support/tokens.ts";

const SHOWCASE = "/komponenti";
const themes: Theme[] = ["light", "dark"];
const themeName = { light: "светла", dark: "тъмна" } as const;

const rgb = (hex: string) => `rgb(${hexToRgb(hex).join(", ")})`;

async function openShowcase(page: Page, theme: Theme) {
  await page.emulateMedia({ colorScheme: theme });
  await page.goto(SHOWCASE);
  await expect(page.getByRole("heading", { level: 1, name: "Компоненти" })).toBeVisible();
}

test("страницата с компоненти показва всички основни компоненти на български", async ({ page }) => {
  await openShowcase(page, "light");

  await expect(page.getByRole("button", { name: "Запиши тренировка" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Отвори панела" })).toBeVisible();
  await expect(page.getByLabel("Километри")).toHaveValue("5,0");
  await expect(page.getByPlaceholder("Как мина?")).toBeVisible();
  await expect(page.locator('[data-slot="card"]').first()).toBeVisible();

  const fromColleague = page.locator('[data-testid="chat-message"][data-from="colleague"]').first();
  await expect(fromColleague).toContainText("Треньор");
  await expect(fromColleague).toContainText("Здравей. Колко бяга вчера и за колко време?");
  await expect(
    page.locator('[data-testid="chat-message"][data-from="user"]').first(),
  ).toBeVisible();

  await expect(page.getByRole("button", { name: "Приеми" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Откажи" })).toBeVisible();
  await expect(page.getByPlaceholder("Пиши на Треньора…")).toBeVisible();
  await expect(page.getByRole("button", { name: "Изпрати" })).toBeVisible();

  // Примерните колеги са Треньор, Финанси и Организатор.
  for (const name of ["Треньор", "Финанси", "Организатор"]) {
    await expect(page.getByText(name, { exact: true }).first()).toBeVisible();
  }
});

for (const theme of themes) {
  test(`цветовете в браузъра съвпадат с таблицата, ${themeName[theme]} тема`, async ({ page }) => {
    await openShowcase(page, theme);
    for (const [name, colors] of Object.entries(COLOR_TABLE)) {
      await expect(page.locator(`[data-token="${name}"]`), name).toHaveCSS(
        "background-color",
        rgb(colors[theme]),
      );
    }
    await expect(page.locator("body")).toHaveCSS(
      "background-color",
      rgb(COLOR_TABLE.background[theme]),
    );
    await expect(page.locator("body")).toHaveCSS("color", rgb(COLOR_TABLE.foreground[theme]));
  });

  test(`всеки текст на страницата има контраст поне 4.5:1, ${themeName[theme]} тема`, async ({
    page,
  }) => {
    await openShowcase(page, theme);
    await page.evaluate(() => document.fonts.ready);

    const texts = await page.evaluate(() => {
      const parse = (value: string) => {
        const parts = value.match(/[\d.]+/g)?.map(Number) ?? [];
        return { rgb: parts.slice(0, 3), alpha: parts.length > 3 ? (parts[3] as number) : 1 };
      };
      const found: { text: string; color: number[]; background: number[]; opaque: boolean }[] = [];
      for (const element of document.querySelectorAll<HTMLElement>("body *")) {
        const ownText = [...element.childNodes]
          .filter((node) => node.nodeType === Node.TEXT_NODE)
          .map((node) => node.textContent?.trim() ?? "")
          .join(" ")
          .trim();
        const fieldText =
          element instanceof HTMLInputElement ? element.value || element.placeholder : "";
        const text = ownText || fieldText;
        if (!text || !element.checkVisibility()) {
          continue;
        }
        let opaque = true;
        let background: number[] | undefined;
        for (
          let node: HTMLElement | null = element;
          node && !background;
          node = node.parentElement
        ) {
          const style = getComputedStyle(node);
          opaque &&= style.opacity === "1";
          const parsed = parse(style.backgroundColor);
          if (parsed.alpha === 1) {
            background = parsed.rgb;
          } else if (parsed.alpha > 0) {
            opaque = false;
          }
        }
        const color = parse(
          element instanceof HTMLInputElement && !element.value
            ? getComputedStyle(element, "::placeholder").color
            : getComputedStyle(element).color,
        );
        found.push({
          text,
          color: color.rgb,
          background: background ?? [255, 255, 255],
          opaque: opaque && color.alpha === 1,
        });
      }
      return found;
    });

    expect(texts.length).toBeGreaterThan(30);
    const triple = (value: number[]) => value as [number, number, number];
    const weak = texts
      .map((item) => ({
        ...item,
        ratio: item.opaque ? contrastRatio(triple(item.color), triple(item.background)) : 0,
      }))
      .filter((item) => item.ratio < MIN_CONTRAST)
      .map((item) => `„${item.text}“ ${item.ratio.toFixed(2)}:1`);
    expect(weak).toEqual([]);
  });
}

test("текст върху оранжево е тъмен", async ({ page }) => {
  await openShowcase(page, "light");
  const primary = page.getByRole("button", { name: "Запиши тренировка" });
  await expect(primary).toHaveCSS("background-color", rgb("#FF5A36"));
  await expect(primary).toHaveCSS("color", rgb("#15131A"));
});

test("размерите идват от tokens: шрифт, закръгляне и височина", async ({ page }) => {
  await openShowcase(page, "light");

  for (const [name, size] of Object.entries(TEXT_TABLE)) {
    await expect(page.locator(`[data-text-size="${name}"]`), name).toHaveCSS("font-size", size);
  }

  const button = page.getByRole("button", { name: "Запиши тренировка" });
  await expect(button).toHaveCSS("height", "44px");
  await expect(button).toHaveCSS("border-radius", "18px");

  const field = page.getByLabel("Километри");
  await expect(field).toHaveCSS("height", "44px");
  await expect(field).toHaveCSS("border-radius", "8px");

  await expect(page.locator('[data-slot="card"]').first()).toHaveCSS("border-radius", "18px");

  const composer = page.getByPlaceholder("Пиши на Треньора…");
  await expect(composer).toHaveCSS("height", "44px");
  const radius = await composer.evaluate((node) =>
    Number.parseFloat(getComputedStyle(node).borderRadius),
  );
  expect(radius).toBeGreaterThanOrEqual(22);
});

test("шрифтът Unbounded е вграден и приложението не иска нищо отвън", async ({ page, context }) => {
  const requests: URL[] = [];
  page.on("request", (request) => requests.push(new URL(request.url())));
  // Заявка извън тази машина не се пуска: ако приложението чака шрифт отвън, няма да го получи.
  await context.route(
    (url) => url.hostname !== "localhost",
    (route) => route.abort(),
  );

  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await openShowcase(page, "light");
  await page.evaluate(() => document.fonts.ready);

  const heading = page.getByRole("heading", { level: 1, name: "Компоненти" });
  await expect(heading).toHaveCSS("font-family", /^"?Unbounded"?,/);
  await expect(page.locator("body")).toHaveCSS("font-family", /^system-ui,/);

  // И двете тегла (500 и 600) се зареждат с кирилица, а не падат на резервния шрифт.
  for (const weight of ["500", "600"]) {
    const loaded = await page.evaluate(async (font) => {
      const faces = await document.fonts.load(font, "Компоненти");
      return faces.map(
        (face) => `${face.family.replaceAll('"', "")} ${face.weight} ${face.status}`,
      );
    }, `${weight} 28px "Unbounded"`);
    expect(loaded).toContain(`Unbounded ${weight} loaded`);
  }

  const fonts = requests.filter((url) => /\.woff2?$/.test(url.pathname));
  expect(fonts.length).toBeGreaterThan(0);
  const external = requests.filter((url) => url.hostname !== "localhost").map(String);
  expect(external).toEqual([]);
});

test("темата следва устройството, сменя се ръчно и изборът се помни", async ({ page }) => {
  const body = page.locator("body");
  const html = page.locator("html");
  const light = rgb(COLOR_TABLE.background.light);
  const dark = rgb(COLOR_TABLE.background.dark);
  const toggle = page.getByRole("group", { name: "Тема" });

  // Без избор: следва устройството, и то на живо.
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  await expect(body).toHaveCSS("background-color", light);
  // Изборът на тема е долу в менюто (#172). Отвореното меню се помни.
  await page.getByRole("button", { name: "Отвори менюто" }).click();
  await expect(toggle.getByRole("button", { name: "Системна" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(body).toHaveCSS("background-color", dark);

  // Ръчен избор срещу настройката на устройството.
  await toggle.getByRole("button", { name: "Светла" }).click();
  await expect(html).toHaveAttribute("data-theme", "light");
  await expect(body).toHaveCSS("background-color", light);

  // Помни се след презареждане, и на другата страница.
  await page.reload();
  await expect(body).toHaveCSS("background-color", light);
  await expect(toggle.getByRole("button", { name: "Светла" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.goto(SHOWCASE);
  await expect(body).toHaveCSS("background-color", light);

  await page.emulateMedia({ colorScheme: "light" });
  await toggle.getByRole("button", { name: "Тъмна" }).click();
  await expect(body).toHaveCSS("background-color", dark);
  await page.reload();
  await expect(body).toHaveCSS("background-color", dark);

  // Връщане към устройството.
  await toggle.getByRole("button", { name: "Системна" }).click();
  await expect(html).not.toHaveAttribute("data-theme");
  await expect(body).toHaveCSS("background-color", light);
  await page.reload();
  await expect(body).toHaveCSS("background-color", light);
});
