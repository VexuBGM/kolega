import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Database, migrateDatabase, openDatabase } from "../db/client.ts";
import { LOCAL_OWNER } from "../db/owner.ts";
import { modules, moduleVersions } from "../db/schema.ts";
import { SAMPLE_FLAG } from "../server.ts";
import { SpecError } from "./spec.ts";
import { currentSpec, ensureSampleModule, loadModuleSpec, sampleSpecMarkdown } from "./store.ts";

describe("зареждане на спецификация", () => {
  let database: Database;

  beforeAll(async () => {
    database = await openDatabase("pglite://memory");
    await migrateDatabase(database);
  });

  afterAll(async () => {
    await database.close();
  });

  it("валидна спецификация става версия 1 на нов модул", async () => {
    const markdown = sampleSpecMarkdown();
    const loaded = await loadModuleSpec(database.db, { ownerId: LOCAL_OWNER, markdown });

    expect(loaded.version).toBe(1);
    expect(loaded.spec.name).toBe("Треньор");

    const [moduleRow] = await database.db
      .select()
      .from(modules)
      .where(eq(modules.id, loaded.moduleId));
    expect(moduleRow).toMatchObject({ ownerId: LOCAL_OWNER, name: "Треньор", currentVersion: 1 });

    const versions = await database.db
      .select()
      .from(moduleVersions)
      .where(eq(moduleVersions.moduleId, loaded.moduleId));
    expect(versions).toHaveLength(1);
    expect(versions[0]).toMatchObject({ ownerId: LOCAL_OWNER, version: 1, specMarkdown: markdown });

    const current = await currentSpec(database.db, {
      ownerId: LOCAL_OWNER,
      moduleId: loaded.moduleId,
    });
    expect(current).toEqual({ version: 1, spec: loaded.spec });
  });

  it("невалидна спецификация се отказва и нищо не се записва", async () => {
    const before = await database.db.select().from(modules);
    const markdown = sampleSpecMarkdown().replace("type: number", "type: километраж");

    const attempt = loadModuleSpec(database.db, { ownerId: LOCAL_OWNER, markdown });
    await expect(attempt).rejects.toBeInstanceOf(SpecError);
    await expect(attempt).rejects.toThrow("recordTypes[0].fields[2].type");

    expect(await database.db.select().from(modules)).toEqual(before);
  });

  it("чужд собственик не вижда спецификацията", async () => {
    const loaded = await loadModuleSpec(database.db, {
      ownerId: LOCAL_OWNER,
      markdown: sampleSpecMarkdown(),
    });
    const current = await currentSpec(database.db, { ownerId: "друг", moduleId: loaded.moduleId });
    expect(current).toBeUndefined();
  });
});

describe("примерен модул „Треньор“", () => {
  let database: Database;

  beforeAll(async () => {
    database = await openDatabase("pglite://memory");
    await migrateDatabase(database);
  });

  afterAll(async () => {
    await database.close();
  });

  it("има тип запис „тренировка“ с дата, вид, километри и минути", async () => {
    const { moduleId } = await ensureSampleModule(database.db, LOCAL_OWNER);
    const current = await currentSpec(database.db, { ownerId: LOCAL_OWNER, moduleId });
    expect(current?.spec.recordTypes).toEqual([
      {
        name: "тренировка",
        fields: [
          { name: "дата", type: "date", required: true },
          { name: "вид", type: "text", required: true },
          { name: "километри", type: "number", required: false },
          { name: "минути", type: "number", required: false },
        ],
      },
    ]);
  });

  it("при второ пускане не се създава втори път", async () => {
    const first = await ensureSampleModule(database.db, LOCAL_OWNER);
    const second = await ensureSampleModule(database.db, LOCAL_OWNER);
    expect(second.moduleId).toBe(first.moduleId);
    expect(await database.db.select().from(modules)).toHaveLength(1);
  });

  it("pnpm dev пуска сървъра с примерния модул", () => {
    const manifest = JSON.parse(
      readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
    ) as { scripts: Record<string, string> };
    expect(manifest.scripts.dev?.split(" ")).toContain(SAMPLE_FLAG);
    expect(manifest.scripts.start?.split(" ")).not.toContain(SAMPLE_FLAG);
  });
});
