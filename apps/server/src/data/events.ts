/**
 * Известия за промени по записите. Входът за данните съобщава тук всяко успешно
 * писане, без значение кой го е направил: чатът, панелът или прието предложение.
 * Оттук приложението научава, че отвореният панел трябва да вземе новите записи.
 *
 * Известията са в паметта на този процес, което стига за един сървър.
 */

export type RecordEvent = {
  ownerId: string;
  moduleId: string;
  recordId: string;
  action: "create" | "update" | "delete" | "revert";
};

type Listener = (event: RecordEvent) => void;

const listeners = new Set<Listener>();

/** Слуша промените по записите. Връща функция, която спира слушането. */
export function onRecordChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function emitRecordChange(event: RecordEvent): void {
  for (const listener of [...listeners]) {
    try {
      listener(event);
    } catch (error) {
      // Слушател с грешка не бива да развали писането, което вече е минало.
      console.error("Слушател на промените по записите хвърли грешка:", error);
    }
  }
}
