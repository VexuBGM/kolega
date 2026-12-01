import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  COLOR_TABLE,
  CONTRAST_PAIRS,
  contrastRatio,
  hexToRgb,
  MIN_CONTRAST,
  parseColorTokens,
  parseThemeScale,
  RADIUS_TABLE,
  SPACING_TABLE,
  TEXT_TABLE,
  type Theme,
  TOKENS_PATH,
} from "./support/tokens.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const tokensFile = join(root, TOKENS_PATH);
const css = existsSync(tokensFile) ? readFileSync(tokensFile, "utf8") : "";
const colors = parseColorTokens(css);
const themes: Theme[] = ["light", "dark"];

describe("tokens (#55): стойностите съвпадат с таблицата", () => {
  for (const theme of themes) {
    it(`цветовете в ${theme === "light" ? "светлата" : "тъмната"} тема`, () => {
      const actual = Object.fromEntries(
        Object.entries(colors).map(([name, value]) => [name, value[theme].toUpperCase()]),
      );
      const expected = Object.fromEntries(
        Object.entries(COLOR_TABLE).map(([name, value]) => [name, value[theme]]),
      );
      expect(actual).toEqual(expected);
    });
  }

  it("светлата тема е основната, тъмната идва от устройството или от ръчния избор", () => {
    expect(css).toMatch(/:root\s*\{[^}]*color-scheme:\s*light dark;/);
    expect(css).toMatch(/:root\[data-theme="light"\]\s*\{\s*color-scheme:\s*light;/);
    expect(css).toMatch(/:root\[data-theme="dark"\]\s*\{\s*color-scheme:\s*dark;/);
  });

  it("всеки цвят стига до Tailwind под същото име", () => {
    const expected = Object.fromEntries(
      Object.keys(COLOR_TABLE).map((name) => [name, `var(--${name})`]),
    );
    expect(parseThemeScale(css, "color")).toEqual(expected);
    // Цветовете по подразбиране на Tailwind са изключени: остават само тези от таблицата.
    expect(css).toMatch(/--color-\*:\s*initial;/);
  });

  it("размерите на шрифта са 12 / 13 / 15 / 18 / 28 / 40 px", () => {
    expect(parseThemeScale(css, "text")).toEqual(TEXT_TABLE);
    expect(css).toMatch(/--text-\*:\s*initial;/);
  });

  it("закръглянето е 18 px за карти и бутони и 8 px за полета", () => {
    expect(parseThemeScale(css, "radius")).toEqual(RADIUS_TABLE);
    expect(css).toMatch(/--radius-\*:\s*initial;/);
  });

  it("отстоянията са 4 / 8 / 12 / 16 / 24 / 32 px, а бутон и поле са високи 44 px", () => {
    expect(parseThemeScale(css, "spacing")).toEqual(SPACING_TABLE);
    expect(css).toMatch(/--spacing-\*:\s*initial;/);
  });

  it("Unbounded е за заглавия и числа, системният шрифт е за текст", () => {
    const fonts = parseThemeScale(css, "font");
    expect(Object.keys(fonts).sort()).toEqual(["display", "sans"]);
    expect(fonts.display).toMatch(/^"Unbounded",/);
    expect(fonts.sans).toMatch(/^system-ui,/);
    expect(fonts.sans).not.toContain("Unbounded");
    expect(css).toMatch(/--font-\*:\s*initial;/);
  });
});

describe("контраст (#55): текстът е поне 4.5:1 върху фона си", () => {
  it("проверява и текста върху оранжево", () => {
    expect(CONTRAST_PAIRS).toContainEqual(["primary-foreground", "primary"]);
  });

  for (const [text, background] of CONTRAST_PAIRS) {
    for (const theme of themes) {
      it(`${text} върху ${background}, ${theme === "light" ? "светла" : "тъмна"} тема`, () => {
        const textColor = colors[text]?.[theme];
        const backgroundColor = colors[background]?.[theme];
        expect(textColor, text).toBeDefined();
        expect(backgroundColor, background).toBeDefined();
        const ratio = contrastRatio(
          hexToRgb(textColor as string),
          hexToRgb(backgroundColor as string),
        );
        expect(ratio).toBeGreaterThanOrEqual(MIN_CONTRAST);
      });
    }
  }

  it("бял текст върху оранжево не стига, затова не е в tokens", () => {
    expect(contrastRatio(hexToRgb("#FFFFFF"), hexToRgb("#FF5A36"))).toBeLessThan(MIN_CONTRAST);
    expect(colors["primary-foreground"]?.light.toUpperCase()).toBe("#15131A");
    expect(colors["primary-foreground"]?.dark.toUpperCase()).toBe("#15131A");
  });
});
