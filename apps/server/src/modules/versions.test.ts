import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDataEntry } from "../data/entry.ts";
import { type Database, migrateDatabase, openDatabase } from "../db/client.ts";
import { LOCAL_OWNER } from "../db/owner.ts";
import { modules, moduleVersions } from "../db/schema.ts";
import { ensureSampleModule, sampleSpecMarkdown } from "./store.ts";
import { lineageOf } from "./versions.ts";

/** Версии отпреди #64 нямат записан родител: записите им трябва да остават видими. */
describe("версии без записан родител", () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase("pglite://memory");
    await migrateDatabase(database);
  });

  afterEach(async () => {
    await database.close();
  });

  it("версия без записан родител е направена от предишната по номер", () => {
    const versions = [
      { version: 1, parentVersion: null },
      { version: 2, parentVersion: null },
      { version: 3, parentVersion: 1 },
    ];
    expect(lineageOf(versions, 2)).toEqual([2, 1]);
    expect(lineageOf(versions, 3)).toEqual([3, 1]);
  });

  it("версия 2 без parent_version: записите по версия 1 остават видими", async () => {
    const { moduleId } = await ensureSampleModule(database.db, LOCAL_OWNER);
    const scope = { ownerId: LOCAL_OWNER, moduleId };
    const fields = { дата: "2026-11-20", вид: "бягане" };
    await (await openDataEntry(database.db, scope)).add({ type: "тренировка", fields }, "user");

    // Втора версия, записана без родител, както преди #64.
    await database.db.insert(moduleVersions).values({
      id: randomUUID(),
      ownerId: LOCAL_OWNER,
      moduleId,
      version: 2,
      specMarkdown: sampleSpecMarkdown(),
    });
    await database.db.update(modules).set({ currentVersion: 2 }).where(eq(modules.id, moduleId));

    const listed = await (await openDataEntry(database.db, scope)).list({ type: "тренировка" });
    expect(listed.count).toBe(1);
  });
});
