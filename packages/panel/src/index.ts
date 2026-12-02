import { type ComponentType, createElement } from "react";
import { createRoot } from "react-dom/client";
import { connectPanel, PanelError } from "./client.ts";

/**
 * Това ползва кодът на панела: записите на своя колега през общия вход и
 * готовите блокове от каталога. Панелът не казва кой колега е. Това го знае приложението.
 */

export type {
  PanelAddInput,
  PanelIssue,
  PanelListQuery,
  PanelListResult,
  PanelRecord,
} from "@kolega/shared";
export * from "./blocks/index.ts";
export { addRecord, listRecords, type RecordsState, useRecords } from "./records.ts";
export { PanelError };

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
