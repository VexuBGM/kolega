/**
 * Таван за заявките на един панел към общия вход (#109). Панел с грешка, например
 * безкраен цикъл с `records_add`, не бива да напълни базата. Броячът е в паметта
 * на процеса: рестартът го нулира, а при няколко процеса всеки брои сам.
 */

/** Най-много толкова заявки от един панел за минута. */
export const PANEL_REQUESTS_PER_MINUTE = 60;

/** Най-много толкова байта (JSON) е един запис от панела: 16 KB. */
export const PANEL_MAX_RECORD_BYTES = 16 * 1024;

const WINDOW_MS = 60_000;

export type PanelLimiter = {
  /** Брои заявка. Връща `false`, ако панелът е над тавана за последната минута. */
  allow(key: string): boolean;
};

export function createPanelLimiter(
  options: { perMinute?: number; now?: () => number } = {},
): PanelLimiter {
  // E2E тестовете викат входа на един колега много пъти и вдигат тавана с тази променлива.
  const fromEnv = Number(process.env.KOLEGA_PANEL_REQUESTS_PER_MINUTE);
  const perMinute =
    options.perMinute ??
    (Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : PANEL_REQUESTS_PER_MINUTE);
  const now = options.now ?? Date.now;
  /** Часовете на приетите заявки по панел, само от последната минута. */
  const seen = new Map<string, number[]>();

  return {
    allow(key) {
      const time = now();
      const recent = (seen.get(key) ?? []).filter((at) => time - at < WINDOW_MS);
      if (recent.length >= perMinute) {
        seen.set(key, recent);
        return false;
      }
      recent.push(time);
      seen.set(key, recent);
      // Панели, които са млъкнали, не пазят памет вечно.
      if (seen.size > 1000) {
        for (const [other, times] of seen) {
          if (times.every((at) => time - at >= WINDOW_MS)) {
            seen.delete(other);
          }
        }
      }
      return true;
    },
  };
}

/** Размерът на записа в байтове като JSON. Нещо, което не става на JSON, е над тавана. */
export function recordBytes(fields: unknown): number {
  try {
    return Buffer.byteLength(JSON.stringify(fields) ?? "", "utf8");
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}
