// Job xóa vật lý: logic nằm trong SQL (app.purge, supabase/migrations) và chạy tự động bằng pg_cron mỗi 15 phút.
// Hàm này để CLI/test gọi tay. Việc KHÔNG trả tin quá hạn được bảo đảm riêng ở lớp đọc (RPC yc_history).
import type { Db } from "../db.ts";
import type { Clock } from "../clock.ts";

export async function runPurge(db: Db, clock: Clock): Promise<{ ok: boolean; deleted: number; error?: string }> {
  const r = (await db.query("SELECT app.purge($1) AS r", [clock.now()])).rows[0].r;
  return { ok: r.ok, deleted: Number(r.deleted ?? 0), ...(r.error ? { error: r.error } : {}) };
}
