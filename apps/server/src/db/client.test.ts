import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Database, migrateDatabase, openDatabase, pingDatabase } from "./client.ts";
import { LOCAL_OWNER } from "./owner.ts";
import { appMeta } from "./schema.ts";

describe("вградена база в паметта", () => {
  // Една база за целия файл: пускането ѝ е бавната част, затова става веднъж.
  let database: Database;

  beforeAll(async () => {
    database = await openDatabase("pglite://memory");
    await migrateDatabase(database);
  });

  afterAll(async () => {
    await database.close();
  });

  it("отговаря на проверката", async () => {
    await expect(pingDatabase(database.db)).resolves.toBeUndefined();
  });

  it("migrations са създали таблиците и през Drizzle се пише и чете", async () => {
    await database.db
      .insert(appMeta)
      .values({ ownerId: LOCAL_OWNER, key: "проба", value: "стойност" });
    const rows = await database.db.select().from(appMeta).where(eq(appMeta.key, "проба"));
    expect(rows).toEqual([{ ownerId: LOCAL_OWNER, key: "проба", value: "стойност" }]);
  });

  it("migrations могат да се пуснат повторно без грешка", async () => {
    await expect(migrateDatabase(database)).resolves.toBeUndefined();
  });

  it("след затваряне проверката пада с грешка", async () => {
    const other = await openDatabase("pglite://memory");
    await other.close();
    await expect(pingDatabase(other.db)).rejects.toThrow();
  });
});

describe("openDatabase", () => {
  it("избира PostgreSQL при postgres:// адрес, без да се свързва предварително", async () => {
    const database = await openDatabase("postgres://user:pass@localhost:5432/kolega");
    expect(database.kind).toBe("postgres");
    await database.close();
  });

  it("избира вградената база при pglite:// адрес", async () => {
    const database = await openDatabase("pglite://memory");
    expect(database.kind).toBe("pglite");
    await database.close();
  });

  it("отказва непознат адрес с ясно съобщение", async () => {
    await expect(openDatabase("mysql://localhost/kolega")).rejects.toThrow("DATABASE_URL");
  });
});
