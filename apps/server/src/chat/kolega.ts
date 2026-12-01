import { eq } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { appMeta } from "../db/schema.ts";
import { t } from "../i18n/bg.ts";

/** Ключът в `app_meta`, под който стои гласът на KOLEGA, когато потребителят го е сменил. */
export const VOICE_SETTING = "voice";

export const DEFAULT_VOICE: string = t.kolega.defaultVoice;

/** Първото съобщение на KOLEGA при празна база. */
export const INTRO_MESSAGE: string = t.kolega.intro;

/** Гласът на KOLEGA: настройката от базата, а ако я няма, стойността по подразбиране. */
export async function loadVoice(db: Db): Promise<string> {
  const rows = await db.select().from(appMeta).where(eq(appMeta.key, VOICE_SETTING));
  return rows[0]?.value || DEFAULT_VOICE;
}

/** Инструкциите (system prompt) на KOLEGA с дадения глас. */
export function kolegaInstructions(voice: string): string {
  return t.kolega.instructions(voice);
}
