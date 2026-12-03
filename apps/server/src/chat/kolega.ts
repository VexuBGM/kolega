import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { userSettings } from "../db/schema.ts";
import { t } from "../i18n/bg.ts";

/** Ключът в настройките на потребителя, под който стои гласът на KOLEGA, ако го е сменил. */
export const VOICE_SETTING = "voice";

export const DEFAULT_VOICE: string = t.kolega.defaultVoice;

/** Първото съобщение на KOLEGA при празна база. */
export const INTRO_MESSAGE: string = t.kolega.intro;

/** Гласът на KOLEGA: настройката на потребителя, а ако я няма, стойността по подразбиране. */
export async function loadVoice(db: Db, ownerId: string): Promise<string> {
  const rows = await db
    .select()
    .from(userSettings)
    .where(and(eq(userSettings.ownerId, ownerId), eq(userSettings.key, VOICE_SETTING)));
  return rows[0]?.value || DEFAULT_VOICE;
}

/** Инструкциите (system prompt) на KOLEGA с дадения глас и каталога на колегите. */
export function kolegaInstructions(
  voice: string,
  catalogue: { name: string; description: string }[] = [],
): string {
  return t.kolega.instructions(voice, catalogue);
}
