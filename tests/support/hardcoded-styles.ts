/**
 * Търси цвят, шрифт или размер, написан направо в кода на приложението, вместо
 * да идва от tokens. Позволените ключове на скалите се четат от самите tokens.
 */
export type Scales = {
  text: ReadonlySet<string>;
  radius: ReadonlySet<string>;
  spacing: ReadonlySet<string>;
  font: ReadonlySet<string>;
};

export type Finding = { line: number; match: string; rule: string };

const PALETTE =
  "slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|black|white";
const COLOR_UTILITIES =
  "bg|text|border|outline|ring|fill|stroke|from|via|to|decoration|divide|accent|caret|shadow|placeholder";
const SPACING_UTILITIES =
  "p[xytrblse]?|m[xytrblse]?|gap(?:-[xy])?|space-[xy]|size|w|h|min-w|min-h|max-w|max-h|inset(?:-[xy])?|top|right|bottom|left|start|end|basis|translate-[xy]";

type Rule = {
  rule: string;
  pattern: RegExp;
  /** Връща true, когато съвпадението е позволено (ключ от tokens). */
  allowed?: (match: RegExpMatchArray, scales: Scales) => boolean;
};

const RULES: Rule[] = [
  { rule: "цвят, написан направо", pattern: /#[0-9a-fA-F]{3,8}\b/g },
  { rule: "цвят, написан направо", pattern: /\b(?:rgba?|hsla?|oklch|oklab|lab|lch)\(/g },
  { rule: "размер, написан направо", pattern: /(?<![\w-])\d*\.?\d+(?:px|rem|em|pt)\b/g },
  { rule: "шрифт, написан направо", pattern: /\bfont-family\s*:|\bfontFamily\b/g },
  { rule: "произволна стойност в клас на Tailwind", pattern: /[a-z]-\[[^\]\s]+\](?!:)/g },
  {
    rule: "цвят от палитрата на Tailwind, не от tokens",
    pattern: new RegExp(`\\b(?:${COLOR_UTILITIES})-(?:${PALETTE})(?:-\\d{2,3})?\\b`, "g"),
  },
  {
    rule: "размер на текст извън tokens",
    pattern: /(?<![\w-])text-(\d?xs|sm|base|lg|\d?xl)\b/g,
    allowed: (match, scales) => scales.text.has(match[1] as string),
  },
  {
    rule: "закръгляне извън tokens",
    pattern: /(?<![\w-])rounded(?:-(?:[trblse]{1,2}))?(?:-(\d?xs|sm|md|lg|\d?xl))?(?![\w-])/g,
    allowed: (match, scales) => match[1] !== undefined && scales.radius.has(match[1]),
  },
  {
    rule: "отстояние извън tokens",
    pattern: new RegExp(
      `(?<![\\w-])-?(?:${SPACING_UTILITIES})-(\\d+(?:\\.\\d+)?)(?![\\w./-])`,
      "g",
    ),
    allowed: (match, scales) => scales.spacing.has(match[1] as string),
  },
  {
    rule: "шрифт извън tokens",
    pattern: /(?<![\w-])font-(sans|serif|mono|display)\b/g,
    allowed: (match, scales) => scales.font.has(match[1] as string),
  },
];

function isComment(line: string): boolean {
  return /^\s*(?:\/\/|\/\*|\*)/.test(line);
}

export function findHardcodedStyles(source: string, scales: Scales): Finding[] {
  const findings: Finding[] = [];
  source.split("\n").forEach((line, index) => {
    if (isComment(line)) {
      return;
    }
    for (const { rule, pattern, allowed } of RULES) {
      for (const match of line.matchAll(pattern)) {
        if (!allowed?.(match, scales)) {
          findings.push({ line: index + 1, match: match[0], rule });
        }
      }
    }
  });
  return findings;
}
