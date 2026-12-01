import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

/** Един разход за истински модел: кога и колко долара. */
export type LedgerEntry = {
  at: string;
  usd: number;
};

/** Дневник на разходите за `pnpm eval`, за да спира при тавана за нощта. */
export type Ledger = {
  read(): Promise<LedgerEntry[]>;
  append(entry: LedgerEntry): Promise<void>;
};

export function memoryLedger(initial: LedgerEntry[] = []): Ledger {
  const entries = [...initial];
  return {
    read: async () => [...entries],
    append: async (entry) => {
      entries.push(entry);
    },
  };
}

/** Дневник във файл с JSON. Липсващ файл значи, че още нищо не е похарчено. */
export function fileLedger(path: string): Ledger {
  async function read(): Promise<LedgerEntry[]> {
    try {
      return JSON.parse(await readFile(path, "utf8")) as LedgerEntry[];
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return [];
      }
      throw error;
    }
  }
  return {
    read,
    append: async (entry) => {
      const entries = [...(await read()), entry];
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, `${JSON.stringify(entries, null, 2)}\n`);
    },
  };
}

/** Една нощ работа: разходи, по-стари от това, не се броят към тавана. */
const NIGHT_MS = 12 * 60 * 60 * 1000;

/** Колко е похарчено през последната нощ спрямо `now`. */
export function spentTonight(entries: LedgerEntry[], now: Date): number {
  return entries
    .filter((entry) => now.getTime() - Date.parse(entry.at) < NIGHT_MS)
    .reduce((sum, entry) => sum + entry.usd, 0);
}
