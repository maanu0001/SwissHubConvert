import { queryOne } from "./db";

/**
 * Fixed-window counter in PostgreSQL (works across app instances, survives restarts).
 * Adds `amount` and returns whether the new total is within `limit`.
 */
export async function hit(key: string, windowSeconds: number, limit: number, amount = 1): Promise<{ allowed: boolean; count: number }> {
  const row = await queryOne<{ count: number }>(
    `INSERT INTO rate_counters (key, window_start, count)
     VALUES ($1, to_timestamp(floor(extract(epoch FROM now()) / $2) * $2), $3)
     ON CONFLICT (key, window_start) DO UPDATE SET count = rate_counters.count + EXCLUDED.count
     RETURNING count`,
    [key, windowSeconds, amount],
  );
  const count = row?.count ?? amount;
  return { allowed: count <= limit, count };
}

/** Current value without incrementing. */
export async function peek(key: string, windowSeconds: number): Promise<number> {
  const row = await queryOne<{ count: number }>(
    "SELECT count FROM rate_counters WHERE key = $1 AND window_start = to_timestamp(floor(extract(epoch FROM now()) / $2) * $2)",
    [key, windowSeconds],
  );
  return row?.count ?? 0;
}

export async function reset(key: string, windowSeconds: number): Promise<void> {
  await queryOne(
    "DELETE FROM rate_counters WHERE key = $1 AND window_start = to_timestamp(floor(extract(epoch FROM now()) / $2) * $2)",
    [key, windowSeconds],
  );
}
