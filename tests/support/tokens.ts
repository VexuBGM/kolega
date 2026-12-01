/**
 * Таблицата с tokens от issue #55 (вариант B „Таблото отпред“) и помощни функции
 * за проверките: четене на tokens от CSS файла и контраст по WCAG.
 * Тук са очакваните стойности. Истинските живеят само в `TOKENS_PATH`.
 */
export const TOKENS_PATH = "apps/web/src/styles/tokens.css";

export type Theme = "light" | "dark";
export type ThemeColors = Record<Theme, string>;

/** Цветовете от таблицата в issue #55. */
export const COLOR_TABLE = {
  background: { light: "#F5F0E6", dark: "#15131A" },
  surface: { light: "#FBF8F2", dark: "#1B1921" },
  card: { light: "#FFFFFF", dark: "#221F29" },
  foreground: { light: "#15131A", dark: "#F5F0E6" },
  muted: { light: "#ECE6D9", dark: "#2C2934" },
  "muted-foreground": { light: "#615C55", dark: "#A9A39A" },
  border: { light: "#DED6C6", dark: "#37333F" },
  primary: { light: "#FF5A36", dark: "#FF5A36" },
  "primary-foreground": { light: "#15131A", dark: "#15131A" },
  "primary-text": { light: "#B8330F", dark: "#FF8A6E" },
  "primary-soft": { light: "#FFE6DD", dark: "#3A211B" },
  success: { light: "#1F7A4D", dark: "#5FC595" },
  "success-soft": { light: "#DDF1E5", dark: "#1B3328" },
  destructive: { light: "#B3261E", dark: "#F2877F" },
} as const satisfies Record<string, ThemeColors>;

/** Размери на шрифта: 12 / 13 / 15 / 18 / 28 / 40 px. */
export const TEXT_TABLE: Record<string, string> = {
  xs: "12px",
  sm: "13px",
  base: "15px",
  lg: "18px",
  xl: "28px",
  "2xl": "40px",
};

/** Закръгляне: 18 px за карти и бутони, 8 px за полета. */
export const RADIUS_TABLE: Record<string, string> = { sm: "8px", lg: "18px" };

/** Отстояния 4 / 8 / 12 / 16 / 24 / 32 px и височина на бутон и поле 44 px. */
export const SPACING_TABLE: Record<string, string> = {
  "0": "0px",
  "1": "4px",
  "2": "8px",
  "3": "12px",
  "4": "16px",
  "6": "24px",
  "8": "32px",
  control: "44px",
};

/** Двойки „текст върху фон“, които компонентите ползват. Всяка трябва да има контраст поне 4.5:1. */
export const CONTRAST_PAIRS: ReadonlyArray<readonly [text: string, background: string]> = [
  ["foreground", "background"],
  ["foreground", "surface"],
  ["foreground", "card"],
  ["foreground", "muted"],
  ["background", "foreground"],
  ["muted-foreground", "background"],
  ["muted-foreground", "surface"],
  ["muted-foreground", "card"],
  ["muted-foreground", "muted"],
  ["primary-foreground", "primary"],
  ["primary-text", "background"],
  ["primary-text", "surface"],
  ["primary-text", "card"],
  ["primary-text", "primary-soft"],
  ["success", "background"],
  ["success", "surface"],
  ["success", "card"],
  ["success", "success-soft"],
  ["destructive", "background"],
  ["destructive", "surface"],
  ["destructive", "card"],
];

export const MIN_CONTRAST = 4.5;

const HEX = "#[0-9a-fA-F]{6}";

/** Чете цветовете от `:root`: `--име: light-dark(#светла, #тъмна);` или `--име: #цвят;`. */
export function parseColorTokens(css: string): Record<string, ThemeColors> {
  const root = css.match(/:root\s*\{([^}]*)\}/)?.[1] ?? "";
  const tokens: Record<string, ThemeColors> = {};
  const pattern = new RegExp(
    `--([a-z0-9-]+):\\s*(?:light-dark\\(\\s*(${HEX})\\s*,\\s*(${HEX})\\s*\\)|(${HEX}))\\s*;`,
    "g",
  );
  for (const match of root.matchAll(pattern)) {
    const [, name, light, dark, both] = match;
    tokens[name as string] = {
      light: (light ?? both) as string,
      dark: (dark ?? both) as string,
    };
  }
  return tokens;
}

/** Чете скалите от блока `@theme`: `--<група>-<ключ>: <стойност>;`. */
export function parseThemeScale(css: string, group: string): Record<string, string> {
  const theme = css.match(/@theme[^{]*\{([^}]*)\}/)?.[1] ?? "";
  const scale: Record<string, string> = {};
  for (const match of theme.matchAll(/--([a-z]+)-([a-z0-9-]+):\s*([^;]+);/g)) {
    const [, matchedGroup, key, value] = match;
    if (matchedGroup === group) {
      scale[key as string] = (value as string).trim();
    }
  }
  return scale;
}

export function hexToRgb(hex: string): [number, number, number] {
  const value = hex.replace("#", "");
  return [0, 2, 4].map((start) => Number.parseInt(value.slice(start, start + 2), 16)) as [
    number,
    number,
    number,
  ];
}

function luminance(rgb: readonly [number, number, number]): number {
  const [r, g, b] = rgb.map((channel) => {
    const value = channel / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Контраст по WCAG 2 между два цвята (от 1 до 21). */
export function contrastRatio(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}
