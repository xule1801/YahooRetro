// Sự kiện server → client qua Supabase Realtime (kênh private "user:<userId>").
// Gọi bằng SQL trong CÙNG giao dịch nghiệp vụ: realtime.send chỉ phát đi khi giao dịch commit,
// nên không cần outbox/retry như thời Prosody.
import type { Db, Tx } from "./db.ts";

export async function notify(q: Db | Tx, userId: string, event: "event" | "buzz", payload: Record<string, unknown>) {
  await q.query("SELECT app.notify($1, $2, $3::jsonb)", [userId, event, JSON.stringify(payload)]);
}
/** Sự kiện danh bạ/tài khoản: friend.request, friend.accepted, friend.removed, contacts.changed, nick.changed, session.revoked. */
export const notifyEvent = (q: Db | Tx, userId: string, type: string) => notify(q, userId, "event", { type });
