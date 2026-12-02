import type { MemoryResponse } from "@kolega/shared";

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** Връзката на настройките за паметта със сървъра. Компонентът я получава отвън за тестовете. */
export type MemoryApi = {
  /** Общата памет на KOLEGA и паметта на всеки колега. */
  load(): Promise<MemoryResponse>;
  /** Изтрива факт. След това той не влиза в контекста на никого. */
  remove(id: number): Promise<void>;
};

export function createMemoryApi(fetchImpl: Fetch = (input, init) => fetch(input, init)): MemoryApi {
  return {
    async load() {
      const response = await fetchImpl("/api/memory");
      if (!response.ok) {
        throw new Error(`Неочакван отговор от сървъра: ${response.status}`);
      }
      return (await response.json()) as MemoryResponse;
    },
    async remove(id) {
      const response = await fetchImpl(`/api/memory/${id}`, { method: "DELETE" });
      // 404 значи, че фактът вече го няма: това е, което потребителят иска.
      if (!response.ok && response.status !== 404) {
        throw new Error(`Неочакван отговор от сървъра: ${response.status}`);
      }
    },
  };
}

export const memoryApi: MemoryApi = createMemoryApi();
