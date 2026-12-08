import pg from "pg";
export type Db = pg.Pool;
export type Tx = pg.PoolClient;

/**
 * Pool Postgres. Supabase bắt buộc TLS:
 * - có YC_DATABASE_CA_CERT → kiểm tra chứng chỉ đầy đủ (khuyên dùng);
 * - không có → vẫn mã hóa nhưng không kiểm chứng chứng chỉ (CA của Supabase không nằm trong kho CA của Node).
 * Máy local (127.0.0.1/localhost) không dùng TLS.
 */
export function createPool(url: string, opts: { max?: number; caCert?: string } = {}) {
  const u = new URL(url);
  const local = ["127.0.0.1", "localhost", "::1", "[::1]", "host.docker.internal"].includes(u.hostname);
  u.searchParams.delete("sslmode"); // tự cấu hình ssl bên dưới; tránh pg diễn giải lại sslmode
  return new pg.Pool({
    connectionString: u.toString(),
    max: opts.max ?? 5,
    idleTimeoutMillis: 10_000,
    ssl: local ? undefined : opts.caCert ? { ca: opts.caCert, rejectUnauthorized: true } : { rejectUnauthorized: false },
  });
}
export async function withTx<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const c = await db.connect();
  try {
    await c.query("BEGIN");
    const r = await fn(c);
    await c.query("COMMIT");
    return r;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally { c.release(); }
}
export const isUniqueViolation = (e: unknown, constraint?: string) =>
  (e as { code?: string })?.code === "23505" && (!constraint || (e as { constraint?: string }).constraint === constraint);
