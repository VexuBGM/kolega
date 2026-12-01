import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Database, migrateDatabase, openDatabase } from "./client.ts";

describe("собственик", () => {
  let database: Database;

  beforeAll(async () => {
    database = await openDatabase("pglite://memory");
    await migrateDatabase(database);
  });

  afterAll(async () => {
    await database.close();
  });

  it("всяка таблица има задължителна колона owner_id", async () => {
    const tables = await database.db
      .select({
        name: sql<string>`t.table_name`,
        ownerNullable: sql<string | null>`c.is_nullable`,
      })
      .from(sql`information_schema.tables t`)
      .leftJoin(
        sql`information_schema.columns c`,
        sql`c.table_schema = t.table_schema and c.table_name = t.table_name and c.column_name = 'owner_id'`,
      )
      .where(sql`t.table_schema = 'public' and t.table_type = 'BASE TABLE'`);

    expect(tables.map((table) => table.name)).toEqual(
      expect.arrayContaining([
        "app_meta",
        "modules",
        "module_versions",
        "records",
        "record_changes",
      ]),
    );
    for (const table of tables) {
      expect(table.ownerNullable, table.name).toBe("NO");
    }
  });
});
