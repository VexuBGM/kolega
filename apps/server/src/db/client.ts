import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { sql } from "drizzle-orm";
import { drizzle as drizzlePg } from "drizzle-orm/node-postgres";
import { migrate as migratePg } from "drizzle-orm/node-postgres/migrator";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import pg from "pg";
import * as schema from "./schema.ts";

/** Общият вид на базата за останалия код, без значение кой драйвер е отдолу. */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

export type Database = {
  kind: "postgres" | "pglite";
  db: Db;
  /** Пуска migrations, които още не са приложени. */
  migrate(migrationsFolder: string): Promise<void>;
  close(): Promise<void>;
};

const migrationsFolder = fileURLToPath(new URL("../../drizzle", import.meta.url));
const PGLITE_PREFIX = "pglite://";

/**
 * Отваря базата по `DATABASE_URL`:
 * - `postgres://…` или `postgresql://…` е истински PostgreSQL;
 * - `pglite://memory` е вградена база в паметта (за тестовете);
 * - `pglite://<папка>` е вградена база на диска (за пускане без Docker).
 */
export async function openDatabase(url: string): Promise<Database> {
  if (/^postgres(ql)?:\/\//.test(url)) {
    const pool = new pg.Pool({ connectionString: url });
    const db = drizzlePg(pool, { schema });
    return {
      kind: "postgres",
      db,
      migrate: (folder) => migratePg(db, { migrationsFolder: folder }),
      close: () => pool.end(),
    };
  }

  if (url.startsWith(PGLITE_PREFIX)) {
    const target = url.slice(PGLITE_PREFIX.length);
    // pgvector е за търсенето в документите (#70).
    const extensions = { vector };
    let client: PGlite;
    if (target === "memory") {
      client = new PGlite({ extensions });
    } else {
      const dataDir = resolve(target);
      await mkdir(dataDir, { recursive: true });
      client = new PGlite(dataDir, { extensions });
    }
    await client.waitReady;
    const db = drizzlePglite(client, { schema });
    return {
      kind: "pglite",
      db,
      migrate: (folder) => migratePglite(db, { migrationsFolder: folder }),
      close: () => client.close(),
    };
  }

  throw new Error(
    "DATABASE_URL трябва да започва с postgres://, postgresql:// или pglite:// (например pglite://memory).",
  );
}

export async function migrateDatabase(database: Database): Promise<void> {
  await database.migrate(migrationsFolder);
}

/** Хвърля грешка, ако базата не отговаря. */
export async function pingDatabase(db: Db): Promise<void> {
  await db.execute(sql`select 1`);
}
