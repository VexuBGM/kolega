import {
  MODEL_ROLES,
  type ModelRole,
  type ModelSettingRequest,
  type ModelSettingsResponse,
} from "@kolega/shared";
import { and, eq, like } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { Db } from "../db/client.ts";
import { LOCAL_OWNER } from "../db/owner.ts";
import { userSettings } from "../db/schema.ts";
import { DEFAULT_MODELS, type ModelRef, type ModelsConfig } from "./config.ts";
import type { ModelLayer } from "./layer.ts";

/**
 * Изборът на модел по роля в настройките (#67). Стои в настройките на потребителя под
 * ключ `model:<роля>` със стойност „доставчик:модел“. Липсващ ред значи модела от
 * конфигурацията на сървъра.
 */

const KEY_PREFIX = "model:";

export const modelSettingKey = (role: ModelRole) => `${KEY_PREFIX}${role}`;

export const refToString = (ref: ModelRef) => `${ref.provider}:${ref.model}`;

function refFromString(value: string): ModelRef | undefined {
  const separator = value.indexOf(":");
  const provider = value.slice(0, separator);
  const model = value.slice(separator + 1);
  return separator > 0 && model !== "" ? { provider, model } : undefined;
}

const isRole = (value: string): value is ModelRole =>
  (MODEL_ROLES as readonly string[]).includes(value);

/** Изборите на собственика от настройките. Роля без избор я няма. */
export async function loadModelChoices(db: Db, ownerId: string): Promise<Partial<ModelsConfig>> {
  const rows = await db
    .select()
    .from(userSettings)
    .where(and(eq(userSettings.ownerId, ownerId), like(userSettings.key, `${KEY_PREFIX}%`)));
  const choices: Partial<ModelsConfig> = {};
  for (const row of rows) {
    const role = row.key.slice(KEY_PREFIX.length);
    const ref = refFromString(row.value);
    if (isRole(role) && ref) {
      choices[role] = ref;
    }
  }
  return choices;
}

/**
 * Слоят с моделите, които собственикът е избрал в настройките. Чете се наново при всяко
 * извикване: така следващият отговор или следващото генериране ползва новия избор.
 */
export async function modelsOf(db: Db, layer: ModelLayer, ownerId: string): Promise<ModelLayer> {
  return layer.withModels(await loadModelChoices(db, ownerId));
}

/** Между кои модели се избира: препоръчаните и тези от конфигурацията на сървъра. */
export function modelOptions(layer: ModelLayer): string[] {
  const all = [...Object.values(DEFAULT_MODELS), ...Object.values(layer.models)];
  return [...new Set(all.map(refToString))];
}

export async function modelSettings(
  db: Db,
  layer: ModelLayer,
  ownerId: string,
): Promise<ModelSettingsResponse> {
  const current = (await modelsOf(db, layer, ownerId)).models;
  const options = modelOptions(layer);
  return {
    roles: MODEL_ROLES.map((role) => ({
      role,
      current: refToString(current[role]),
      recommended: refToString(DEFAULT_MODELS[role]),
      options,
    })),
  };
}

export async function saveModelChoice(
  db: Db,
  ownerId: string,
  role: ModelRole,
  ref: ModelRef,
): Promise<void> {
  await db
    .insert(userSettings)
    .values({ ownerId, key: modelSettingKey(role), value: refToString(ref) })
    .onConflictDoUpdate({
      target: [userSettings.ownerId, userSettings.key],
      set: { value: refToString(ref) },
    });
}

const choiceRequest = z.strictObject({
  model: z.string(),
}) satisfies z.ZodType<ModelSettingRequest>;

/** Моделите по роля в настройките: какво е избрано и смяна на избора. */
export function modelSettingsRoutes(deps: { db: Db; models: ModelLayer }) {
  const app = new Hono();
  // Засега потребителят е един и няма вход.
  const ownerId = LOCAL_OWNER;

  app.get("/", async (c) =>
    c.json((await modelSettings(deps.db, deps.models, ownerId)) satisfies ModelSettingsResponse),
  );

  app.put("/:role", async (c) => {
    const role = c.req.param("role");
    if (!isRole(role)) {
      return c.json({ error: "unknown-role" }, 404);
    }
    const body = choiceRequest.safeParse(await c.req.json().catch(() => undefined));
    const ref = body.success ? refFromString(body.data.model) : undefined;
    // Само модел от списъка: така не се избира доставчик, когото сървърът не познава.
    if (!ref || !modelOptions(deps.models).includes(refToString(ref))) {
      return c.json({ error: "unknown-model" }, 400);
    }
    await saveModelChoice(deps.db, ownerId, role, ref);
    return c.json(
      (await modelSettings(deps.db, deps.models, ownerId)) satisfies ModelSettingsResponse,
    );
  });

  return app;
}
