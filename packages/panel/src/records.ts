import type { PanelAddInput, PanelListQuery, PanelListResult, PanelRecord } from "@kolega/shared";
import { useEffect, useState, useSyncExternalStore } from "react";
import { callTool, invalidateRecords, recordsRevision, subscribeToRecords } from "./client.ts";

/** Записите на колегата през общия вход: четене, добавяне и обновяване на живо. */

/** Записи от един тип, най-новите първи. */
export function listRecords(query: PanelListQuery): Promise<PanelListResult> {
  return callTool<PanelListResult>("records_list", query);
}

/**
 * Добавя запис. Минава през същата проверка по типа запис като всичко друго,
 * затова невалиден запис хвърля `PanelError` с грешните полета.
 */
export async function addRecord(input: PanelAddInput): Promise<PanelRecord> {
  const record = await callTool<PanelRecord>("records_add", input);
  invalidateRecords();
  return record;
}

export type RecordsState = {
  /** Последните взети записи. Остават на екрана, докато идват новите. */
  data: PanelListResult | undefined;
  error: string | undefined;
  loading: boolean;
};

/**
 * Записите за един въпрос. Взима ги наново сам, когато приложението каже, че има
 * нов или променен запис, без панелът да се зарежда наново.
 */
export function useRecords(query: PanelListQuery): RecordsState {
  const revision = useSyncExternalStore(subscribeToRecords, recordsRevision);
  const [state, setState] = useState<RecordsState>({
    data: undefined,
    error: undefined,
    loading: true,
  });
  const key = JSON.stringify(query);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `revision` значи „вземи наново“.
  useEffect(() => {
    let current = true;
    listRecords(JSON.parse(key) as PanelListQuery).then(
      (data) => current && setState({ data, error: undefined, loading: false }),
      (error: unknown) =>
        current &&
        setState((previous) => ({
          data: previous.data,
          error: error instanceof Error ? error.message : String(error),
          loading: false,
        })),
    );
    return () => {
      current = false;
    };
  }, [key, revision]);

  return state;
}
