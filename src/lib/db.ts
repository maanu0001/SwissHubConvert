import pg from "pg";
import { config } from "./config";

// bigint (int8) → number; our values (bytes, counts) stay far below 2^53.
pg.types.setTypeParser(20, (v) => Number(v));

const g = globalThis as unknown as { __shcPool?: pg.Pool };

export function pool(): pg.Pool {
  if (!g.__shcPool) {
    g.__shcPool = new pg.Pool({
      connectionString: config.databaseUrl,
      max: Number(process.env.DB_POOL_SIZE ?? 10),
      idleTimeoutMillis: 30_000,
      application_name: process.env.SHC_ROLE ?? "swisshub-convert",
      // Date filters in the admin history use local (Swiss) days.
      options: `-c TimeZone=${process.env.APP_TIMEZONE ?? "Europe/Zurich"}`,
    });
    g.__shcPool.on("error", (err) => console.error("[db] idle client error:", err.message));
  }
  return g.__shcPool;
}

export async function query<T extends pg.QueryResultRow = pg.QueryResultRow>(text: string, params: unknown[] = []): Promise<T[]> {
  const r = await pool().query<T>(text, params as unknown[]);
  return r.rows;
}

export async function queryOne<T extends pg.QueryResultRow = pg.QueryResultRow>(text: string, params: unknown[] = []): Promise<T | undefined> {
  const rows = await query<T>(text, params);
  return rows[0];
}

export async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool().connect();
  try {
    await c.query("BEGIN");
    const r = await fn(c);
    await c.query("COMMIT");
    return r;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}
