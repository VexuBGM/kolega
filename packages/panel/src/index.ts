import type { PanelAddInput, PanelListQuery, PanelListResult, PanelRecord } from "@kolega/shared";
import {
  type ComponentType,
  createElement,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { createRoot } from "react-dom/client";
import {
  callTool,
  connectPanel,
  invalidateRecords,
  PanelError,
  recordsRevision,
  subscribeToRecords,
} from "./client.ts";

/**
 * Това ползва кодът на панела: записите на своя колега през общия вход.
 * Панелът не казва кой колега е. Това го знае приложението.
 */

export type {
  PanelAddInput,
  PanelIssue,
  PanelListQuery,
  PanelListResult,
  PanelRecord,
} from "@kolega/shared";
export { PanelError };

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

/** Свързва панела с приложението и го рисува. Вика се от сборката, не от кода на панела. */
export function mountPanel(Panel: ComponentType) {
  const root = document.getElementById("root");
  if (!root) {
    throw new Error("Липсва елементът #root в панела.");
  }
  // Първо връзката: така tokens на приложението са сложени преди първото рисуване.
  connectPanel().then(
    () => createRoot(root).render(createElement(Panel)),
    (error: unknown) => {
      root.textContent = "Панелът не се свърза с приложението.";
      console.error(error);
    },
  );
}
