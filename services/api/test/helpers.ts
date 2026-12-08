import pg from "pg";
import { Writable } from "node:stream";
import { buildApp, type Deps } from "../src/app.ts";
import { loadConfig } from "../src/config.ts";
import { createPool } from "../src/db.ts";
import { FakeClock } from "../src/clock.ts";
import { createInvite } from "../src/modules/invites.ts";
import { createSupabaseAuth } from "../src/supabase-auth.ts";

export const dbUrl = () => process.env.YC_DATABASE_URL!;

/** XÓA SẠCH dữ liệu app + user Supabase Auth ẩn + hàng đợi realtime. Chỉ chạy trên Supabase local của test. */
export async function resetDb() {
  const u = new URL(dbUrl());
  if (process.env.YC_TEST_STACK !== "1" || !["127.0.0.1", "localhost"].includes(u.hostname)) throw new Error("resetDb bị chặn: không phải database test");
  const c = new pg.Client({ connectionString: dbUrl() });
  await c.connect();
  const { rows } = await c.query(`SELECT tablename FROM pg_tables WHERE schemaname='app' AND tablename <> 'settings'`);
  if (rows.length) await c.query(`TRUNCATE ${rows.map((r) => `app."${r.tablename}"`).join(",")} CASCADE`);
  await c.query(`DELETE FROM auth.users WHERE email LIKE '%@' || $1`, [process.env.YC_SUPABASE_AUTH_EMAIL_DOMAIN ?? "users.zahu.invalid"]);
  await c.query(`DELETE FROM realtime.messages`);
  await c.end();
}

export class CaptureOtp {
  sent: Array<{ channel: "email" | "phone"; to: string; text: string }> = [];
  async sendEmail(to: string, _subject: string, text: string) { this.sent.push({ channel: "email", to, text }); }
  async sendSms(to: string, text: string) { this.sent.push({ channel: "phone", to, text }); }
  lastOtp(to: string) {
    const m = [...this.sent].reverse().find((s) => s.to === to)?.text.match(/\b(\d{6})\b/);
    return m?.[1];
  }
}

export async function makeTestApp(overrides: Partial<Deps> = {}) {
  const config = loadConfig();
  const db = createPool(config.databaseUrl);
  const logs: string[] = [];
  const logStream = new Writable({ write(chunk, _e, cb) { logs.push(chunk.toString()); cb(); } });
  const deps: Deps = {
    db, config, clock: new FakeClock(Date.UTC(2026, 10, 1, 8, 0, 0)),
    otp: new CaptureOtp(), sbAuth: createSupabaseAuth(config.supabase), logStream, ...overrides,
  };
  const app = await buildApp(deps);
  return {
    app, deps, logs,
    clock: deps.clock as FakeClock, otp: deps.otp as CaptureOtp,
    /** Sự kiện realtime đã phát tới kênh user:<userId> (đọc thẳng bảng realtime.messages). */
    async events(userId: string, event?: string) {
      const { rows } = await db.query(
        `SELECT event, payload FROM realtime.messages WHERE topic=$1 AND extension='broadcast' ${event ? "AND event=$2" : ""} ORDER BY inserted_at, id`,
        event ? [`user:${userId}`, event] : [`user:${userId}`]);
      return rows as Array<{ event: string; payload: Record<string, unknown> }>;
    },
    /** Giả lập nhịp tim hiện diện của client (yc_heartbeat). */
    async setPresence(userId: string, mode: "online" | "busy" | "away" | "invisible" | "offline", agoSec = 0) {
      await db.query(`INSERT INTO app.presence(user_id, mode, seen_at) VALUES ($1,$2, now() - make_interval(secs => $3))
        ON CONFLICT (user_id) DO UPDATE SET mode=EXCLUDED.mode, seen_at=EXCLUDED.seen_at`, [userId, mode, agoSec]);
    },
    async close() { await app.close(); await db.end(); },
  };
}
export type TestApp = Awaited<ReturnType<typeof makeTestApp>>;

export async function api(t: TestApp, method: string, url: string, body?: unknown, token?: string, headers: Record<string, string> = {}) {
  const res = await t.app.inject({
    method: method as "GET", url, payload: body as object | undefined,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
  });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : undefined };
}

let seq = 0;
/** Tạo tài khoản qua luồng đăng ký thật (mã mời → OTP → hoàn tất). */
export async function registerUser(t: TestApp, nick?: string, channel: "email" | "phone" = "email") {
  seq++;
  const n = nick ?? `user${Date.now() % 100000}_${seq}`;
  const address = channel === "email" ? `${n.toLowerCase()}@example.test` : `+849${String(10000000 + seq).slice(-8)}`;
  const inv = await createInvite(t.deps.db, t.clock, { maxUses: 1, days: 7 });
  const s = await api(t, "POST", "/v1/registration/start", { inviteCode: inv.code, channel, address });
  if (s.status !== 202) throw new Error(`start ${s.status} ${JSON.stringify(s.body)}`);
  const otp = t.otp.lastOtp(address)!;
  const v = await api(t, "POST", "/v1/registration/verify", { registrationId: s.body.registrationId, otp });
  const c = await api(t, "POST", "/v1/registration/complete", { verificationToken: v.body.verificationToken, password: "Mat-khau-du-dai-1", nick: n });
  if (c.status !== 201) throw new Error(`complete ${c.status} ${JSON.stringify(c.body)}`);
  return { userId: c.body.userId as string, nick: n, token: c.body.token as string, address };
}
