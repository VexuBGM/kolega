/** Един запомнен факт: кратко изречение за потребителя. */
export type MemoryFact = {
  id: number;
  text: string;
  /** Момент на записване във формат ISO 8601. */
  createdAt: string;
};

/** Паметта на един колега. */
export type ColleagueMemory = {
  colleague: { id: string; name: string };
  facts: MemoryFact[];
};

/**
 * Отговорът на `GET /api/memory`: общата памет на KOLEGA и паметта на всеки колега.
 * Изтрит факт се маха с `DELETE /api/memory/:id`.
 */
export type MemoryResponse = {
  kolega: MemoryFact[];
  colleagues: ColleagueMemory[];
};
