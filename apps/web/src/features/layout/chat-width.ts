/** Ширината на чата до панела на лаптоп, в пиксели. Влачи се за границата. */
export const CHAT_WIDTH = { min: 300, max: 640, initial: 380, step: 16 } as const;

export const CHAT_WIDTH_STORAGE_KEY = "kolega-chat-width";

export function clampChatWidth(width: number): number {
  return Math.round(Math.min(CHAT_WIDTH.max, Math.max(CHAT_WIDTH.min, width)));
}

export function readChatWidth(): number {
  try {
    const stored = Number(localStorage.getItem(CHAT_WIDTH_STORAGE_KEY) ?? Number.NaN);
    return Number.isFinite(stored) ? clampChatWidth(stored) : CHAT_WIDTH.initial;
  } catch {
    // Браузърът не дава място за запомняне: остава ширината по подразбиране.
    return CHAT_WIDTH.initial;
  }
}

export function saveChatWidth(width: number): void {
  try {
    localStorage.setItem(CHAT_WIDTH_STORAGE_KEY, String(clampChatWidth(width)));
  } catch {
    // Ширината важи до презареждане.
  }
}
