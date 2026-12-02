/** Общото за блоковете: как се пишат числа и дати на български. */

const LOCALE = "bg-BG";

/** Число с до един знак след запетаята („7,5“). Липсващо число е „–“. */
export function formatNumber(value: unknown): string {
  return typeof value === "number" && Number.isFinite(value)
    ? value.toLocaleString(LOCALE, { maximumFractionDigits: 1 })
    : "–";
}

/** Дата „ГГГГ-ММ-ДД“ като ден и месец („30.11“). Друг текст остава какъвто е. */
export function formatDate(value: unknown): string {
  if (typeof value !== "string" || value === "") {
    return "–";
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  return match ? `${match[3]}.${match[2]}` : value;
}

/** Стойност с мерна единица след нея, ако има такава. */
export const withUnit = (text: string, unit: string | undefined) =>
  unit && text !== "–" ? `${text} ${unit}` : text;

const pad = (value: number) => String(value).padStart(2, "0");

/** Датата като „ГГГГ-ММ-ДД“ по часовника на устройството. */
export function toIsoDate(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
