import type { ModelRole } from "./index.ts";

/** Изборът на модел за една роля. Моделите са във вида „доставчик:модел“. */
export type ModelRoleSetting = {
  role: ModelRole;
  /** Моделът, който ролята ползва сега. */
  current: string;
  /** Препоръчаният модел за ролята („Изисквания към AI модела“ #18). */
  recommended: string;
  /** Моделите, между които се избира. */
  options: string[];
};

/** Отговорът на `GET /api/settings/models`: по един ред за всяка от 4-те роли. */
export type ModelSettingsResponse = {
  roles: ModelRoleSetting[];
};

/** Тялото на `PUT /api/settings/models/:role`. */
export type ModelSettingRequest = {
  model: string;
};

/** Колега в кошчето. Моментите са във формат ISO 8601. */
export type TrashEntry = {
  id: string;
  name: string;
  deletedAt: string;
  /** Кога ще се изтрие завинаги заедно с данните си. */
  purgeAt: string;
};

/**
 * Отговорът на `GET /api/trash`. Колега влиза в кошчето с `POST /api/trash`
 * и се връща с `POST /api/trash/:id/restore`.
 */
export type TrashResponse = {
  modules: TrashEntry[];
};
