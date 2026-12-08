// Kiểm tra nhanh bản triển khai Vercel + Supabase: 2 tài khoản đăng ký bằng mã mời (kênh SMS giả lập) →
// kết bạn → trạng thái → nhắn tin (có xác nhận đã chuyển) → Buzz. Dữ liệu thử có tiền tố "smoke".
//   YC_DATABASE_URL=<chuỗi kết nối Supabase> node tests/deploy/smoke.mjs <apiBase> <inviteCode1> <inviteCode2>
// OTP đọc từ app.fake_sms_outbox (chỉ khi YC_SMS_PROVIDER=fake trên Vercel). Xóa 2 tài khoản smoke sau khi chạy nếu muốn.
import pg from "pg";
import { ChatCore } from "../../apps/windows/core/chat-core.js";

const [apiBase, inv1, inv2] = process.argv.slice(2);
if (!inv2 || !process.env.YC_DATABASE_URL) { console.error("Cách dùng: YC_DATABASE_URL=... node tests/deploy/smoke.mjs <apiBase> <invite1> <invite2>"); process.exit(2); }
const insecure = process.env.YC_DEV_INSECURE_TLS === "1";
const local = /@(127\.0\.0\.1|localhost)[:/]/.test(process.env.YC_DATABASE_URL);
const db = new pg.Client({ connectionString: process.env.YC_DATABASE_URL.replace(/[?&]sslmode=[^&]*/, ""), ssl: local ? undefined : { rejectUnauthorized: false } });
await db.connect();
const run = Date.now().toString(36).slice(-5);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (fn, ms, what) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return; await sleep(100); } throw new Error("Hết thời gian chờ: " + what); };
const step = (s) => console.log("✓", s);

async function otpFor(phone) {
  for (let i = 0; i < 60; i++) {
    const r = (await db.query("SELECT body FROM app.fake_sms_outbox WHERE phone=$1 ORDER BY id DESC LIMIT 1", [phone])).rows[0];
    const o = r?.body.match(/\b(\d{6})\b/)?.[1]; if (o) return o;
    await sleep(250);
  }
  throw new Error("Không thấy OTP cho " + phone);
}
let seq = 0;
async function register(core, invite, nick) {
  const phone = "+8490" + String(Date.now() + seq++).slice(-7);
  const s = await core.registerStart(invite, "phone", phone);
  const v = await core.registerVerify(s.registrationId, await otpFor(phone));
  await core.registerComplete(v.verificationToken, "Mat-khau-smoke-test-1", nick);
}

const A = new ChatCore({ apiBase, insecureTls: insecure });
const B = new ChatCore({ apiBase, insecureTls: insecure });
try {
  await register(A, inv1, `smokeA_${run}`); await register(B, inv2, `smokeB_${run}`);
  step("đăng ký 2 tài khoản bằng mã mời + OTP (SMS giả lập)");
  await A.sendFriendRequest((await A.lookup(B.me.nick)).userId);
  await B.decideRequest((await B.listRequests()).incoming[0].requestId, "accept");
  step("kết bạn");
  await A.connect(); await B.connect();
  await waitFor(() => A.presence.get(B.me.userId)?.mode === "online", 8000, "thấy B online");
  step("kết nối Supabase Realtime và thấy trạng thái Online");
  const m = await A.sendMessage(B.me.userId, "Xin chào từ máy chủ :)");
  await waitFor(() => B.conversation(A.me.userId).some((x) => x.originId === m.originId), 8000, "B nhận tin");
  await waitFor(() => A.conversation(B.me.userId).find((x) => x.originId === m.originId)?.status === "delivered", 8000, "xác nhận đã chuyển");
  step("nhắn tin + xác nhận đã chuyển");
  const got = []; B.on("buzz", (b) => got.push(b));
  const r = await A.buzz(B.me.userId);
  if (!r.ok) throw new Error("Buzz lỗi: " + r.code);
  await waitFor(() => got.length === 1, 5000, "B nhận Buzz");
  step("Buzz");
  console.log(`SMOKE OK — ${apiBase}`);
} catch (e) {
  console.error("SMOKE FAIL:", e.message);
  process.exitCode = 1;
} finally {
  await A.disconnect(); await B.disconnect(); await db.end();
}
