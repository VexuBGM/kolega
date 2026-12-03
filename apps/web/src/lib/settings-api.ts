import type {
  ModelRole,
  ModelSettingRequest,
  ModelSettingsResponse,
  ModuleSummary,
  ModuleVersion,
  ModuleVersionsResponse,
  TrashEntry,
  TrashResponse,
} from "@kolega/shared";
import { fetchModules } from "./modules-api";

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

const json = { "content-type": "application/json" };

async function ok(response: Response): Promise<Response> {
  if (!response.ok) {
    throw new Error(`Неочакван отговор от сървъра: ${response.status}`);
  }
  return response;
}

/** Моделите по роля в настройките (#67). Компонентът я получава отвън за тестовете. */
export type ModelSettingsApi = {
  load(): Promise<ModelSettingsResponse>;
  /** Избира модел („доставчик:модел“) за ролята. Връща новото състояние. */
  choose(role: ModelRole, model: string): Promise<ModelSettingsResponse>;
};

export function createModelSettingsApi(
  fetchImpl: Fetch = (input, init) => fetch(input, init),
): ModelSettingsApi {
  return {
    async load() {
      return (await (
        await ok(await fetchImpl("/api/settings/models"))
      ).json()) as ModelSettingsResponse;
    },
    async choose(role, model) {
      const response = await fetchImpl(`/api/settings/models/${role}`, {
        method: "PUT",
        headers: json,
        body: JSON.stringify({ model } satisfies ModelSettingRequest),
      });
      return (await (await ok(response)).json()) as ModelSettingsResponse;
    },
  };
}

/** Колегите и кошчето в настройките (#67). */
export type ColleaguesApi = {
  /** Колегите извън кошчето. */
  list(): Promise<ModuleSummary[]>;
  trash(): Promise<TrashEntry[]>;
  /** Мести колегата в кошчето. */
  remove(moduleId: string): Promise<void>;
  /** Връща колегата от кошчето с всичките му данни. */
  restore(moduleId: string): Promise<void>;
  /** Версиите на колегата от най-новата (#64). */
  versions(moduleId: string): Promise<ModuleVersion[]>;
  /** Прави версията текуща: и спецификацията, и панела. */
  restoreVersion(moduleId: string, version: number): Promise<void>;
};

export function createColleaguesApi(
  fetchImpl: Fetch = (input, init) => fetch(input, init),
): ColleaguesApi {
  return {
    list: fetchModules,
    async trash() {
      return ((await (await ok(await fetchImpl("/api/trash"))).json()) as TrashResponse).modules;
    },
    async remove(moduleId) {
      await ok(
        await fetchImpl("/api/trash", {
          method: "POST",
          headers: json,
          body: JSON.stringify({ moduleId }),
        }),
      );
    },
    async restore(moduleId) {
      await ok(
        await fetchImpl(`/api/trash/${encodeURIComponent(moduleId)}/restore`, { method: "POST" }),
      );
    },
    async versions(moduleId) {
      const response = await fetchImpl(`/api/modules/${encodeURIComponent(moduleId)}/versions`);
      return ((await (await ok(response)).json()) as ModuleVersionsResponse).versions;
    },
    async restoreVersion(moduleId, version) {
      await ok(
        await fetchImpl(
          `/api/modules/${encodeURIComponent(moduleId)}/versions/${version}/restore`,
          { method: "POST" },
        ),
      );
    },
  };
}

export const modelSettingsApi: ModelSettingsApi = createModelSettingsApi();
export const colleaguesApi: ColleaguesApi = createColleaguesApi();
