import {
  type ModuleDetails,
  type ModuleSummary,
  type ModulesResponse,
  type PanelToolName,
  type PanelToolResponse,
  RECORDS_CHANGED_EVENT,
} from "@kolega/shared";

const moduleUrl = (moduleId: string) => `/api/modules/${encodeURIComponent(moduleId)}`;

/** Колегите на потребителя. */
export async function fetchModules(): Promise<ModuleSummary[]> {
  const response = await fetch("/api/modules");
  if (!response.ok) {
    throw new Error(`Неочакван отговор от сървъра: ${response.status}`);
  }
  return ((await response.json()) as ModulesResponse).modules;
}

/** Един колега със състоянието на панела му. Няма го: `undefined`. */
export async function fetchModule(moduleId: string): Promise<ModuleDetails | undefined> {
  const response = await fetch(moduleUrl(moduleId));
  if (response.status === 404) {
    return undefined;
  }
  if (!response.ok) {
    throw new Error(`Неочакван отговор от сървъра: ${response.status}`);
  }
  return (await response.json()) as ModuleDetails;
}

/** Адресът на събрания панел. `key` се сменя при нова сборка. */
export const panelUrl = (moduleId: string, key: string) =>
  `${moduleUrl(moduleId)}/panel?k=${encodeURIComponent(key)}`;

/**
 * Праща действие от панела към общия вход на сървъра. Колегата е в адреса и го
 * избира приложението. Името на действието е в тялото, не в адреса.
 */
export async function callPanelTool(
  moduleId: string,
  name: PanelToolName,
  args: Record<string, unknown>,
): Promise<PanelToolResponse> {
  const response = await fetch(`${moduleUrl(moduleId)}/panel/tools`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name, arguments: args }),
  });
  return (await response.json()) as PanelToolResponse;
}

/**
 * Слуша за нови, променени и изтрити записи на колегата. `onChange` се вика и
 * след прекъсната връзка, защото междувременно може да е пропусната промяна.
 */
export function watchRecords(moduleId: string, onChange: () => void): () => void {
  const source = new EventSource(`${moduleUrl(moduleId)}/events`);
  let wasReady = false;
  source.addEventListener("ready", () => {
    if (wasReady) {
      onChange();
    }
    wasReady = true;
  });
  source.addEventListener(RECORDS_CHANGED_EVENT, onChange);
  return () => source.close();
}

const buildUrl = (buildId: number) => `/api/builds/${buildId}`;

/** Адресът на прегледа на панела при строенето (#63). `key` се сменя при нов код. */
export const previewUrl = (buildId: number, key: string) =>
  `${buildUrl(buildId)}/panel?k=${encodeURIComponent(key)}`;

/** Действие от прегледа на панела: върху примерните данни на строенето, не върху истински записи. */
export async function callPreviewTool(
  buildId: number,
  name: PanelToolName,
  args: Record<string, unknown>,
): Promise<PanelToolResponse> {
  const response = await fetch(`${buildUrl(buildId)}/panel/tools`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name, arguments: args }),
  });
  return (await response.json()) as PanelToolResponse;
}
