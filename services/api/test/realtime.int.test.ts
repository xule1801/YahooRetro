// Tích hợp thật: API + Supabase local (Postgres + Auth + Realtime + RLS). Thay cho xmpp.int.test.ts thời Prosody.
// Kiểm tra các quy tắc trước đây do mod_yc_policy thực thi: chỉ bạn bè nhắn/xem trạng thái, chống trùng, kênh riêng tư,
// chống giả mạo sự kiện, hạn 30 ngày ở lớp đọc, thu hồi phiên có hiệu lực ngay.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createClient, type SupabaseClient, type RealtimeChannel } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { makeTestApp, resetDb, api, registerUser, type TestApp } from "./helpers.ts";
import { runPurge } from "../src/jobs/purge.ts";
import { systemClock } from "../src/clock.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor<T>(fn: () => T | Promise<T>, ms = 8000, label = "điều kiện"): Promise<T> {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await sleep(50); }
  throw new Error("Hết thời gian chờ: " + label);
}

type User = { userId: string; token: string; nick: string };
type Rt = { sb: SupabaseClient; inbox: Array<{ event: string; payload: any }>; channels: RealtimeChannel[] };
let t: TestApp;
const open: Rt[] = [];

beforeEach(async () => { await resetDb(); t = await makeTestApp({ clock: systemClock }); });
afterEach(async () => {
  for (const r of open.splice(0)) { await r.sb.removeAllChannels().catch(() => {}); r.sb.realtime.disconnect(); }
  await t.close();
});

async function befriend(a: User, b: User) {
  const r = await api(t, "POST", "/v1/friend-requests", { toUserId: b.userId }, a.token);
  await api(t, "POST", `/v1/friend-requests/${r.body.requestId}/accept`, {}, b.token);
}

/** Đăng nhập Realtime như client thật: lấy phiên Supabase từ API rồi dùng supabase-js. */
async function connect(u: User): Promise<Rt> {
  const s = (await api(t, "POST", "/v1/realtime/session", {}, u.token)).body;
  const sb = createClient(s.url, s.publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
  await sb.auth.setSession({ access_token: s.accessToken, refresh_token: s.refreshToken });
  await sb.realtime.setAuth(s.accessToken);
  const rt: Rt = { sb, inbox: [], channels: [] };
  open.push(rt);
  return rt;
}
function subscribe(ch: RealtimeChannel): Promise<string> {
  return new Promise((resolve) => {
    const done = setTimeout(() => resolve("TIMEOUT"), 8000);
    ch.subscribe((status) => { if (status !== "CLOSED") { clearTimeout(done); resolve(status); } });
  });
}
async function listenUser(rt: Rt, userId: string) {
  const ch = rt.sb.channel(`user:${userId}`, { config: { private: true } });
  ch.on("broadcast", { event: "*" }, (m) => rt.inbox.push({ event: m.event, payload: m.payload }));
  rt.channels.push(ch);
  return { ch, status: await subscribe(ch) };
}
async function presenceChannel(rt: Rt, ownerId: string) {
  const ch = rt.sb.channel(`presence:${ownerId}`, { config: { private: true, presence: { key: randomUUID() } } });
  ch.on("presence", { event: "sync" }, () => {});
  rt.channels.push(ch);
  return { ch, status: await subscribe(ch) };
}
const presenceOf = (ch: RealtimeChannel) => Object.values(ch.presenceState()).flat() as any[];

describe("tin nhắn 1-1 qua RPC + Realtime", () => {
  it("chỉ bạn bè nhắn được; người nhận nhận realtime trên kênh riêng; người gửi nhận ack có id và giờ server", async () => {
    const a = await registerUser(t, "alice"), b = await registerUser(t, "bob"), c = await registerUser(t, "carol");
    const ra = await connect(a), rb = await connect(b), rc = await connect(c);
    expect((await listenUser(rb, b.userId)).status).toBe("SUBSCRIBED");
    const stranger = await ra.sb.rpc("yc_send_message", { p_to: c.userId, p_origin_id: randomUUID(), p_body: "chào" });
    expect(stranger.error?.message).toBe("NOT_FRIENDS");

    await befriend(a, b);
    const oid = randomUUID();
    const sent = await ra.sb.rpc("yc_send_message", { p_to: b.userId, p_origin_id: oid, p_body: "Xin chào :)" });
    expect(sent.error).toBeNull();
    expect(sent.data).toMatchObject({ originId: oid });
    expect(Date.parse(sent.data.ts)).toBeGreaterThan(Date.now() - 60_000);
    const got = await waitFor(() => rb.inbox.find((m) => m.event === "message"), 8000, "tin tới bob");
    expect(got!.payload).toMatchObject({ from: a.userId, to: b.userId, originId: oid, body: "Xin chào :)", id: sent.data.id });
    // carol (không phải bạn) không vào được kênh của bob
    expect((await listenUser(rc, b.userId)).status).not.toBe("SUBSCRIBED");
  });

  it("gửi lại cùng originId (mất mạng trước khi nhận ack) không tạo bản sao, trả cùng id", async () => {
    const a = await registerUser(t, "alice"), b = await registerUser(t, "bob");
    await befriend(a, b);
    const ra = await connect(a);
    const oid = randomUUID();
    const [r1, r2] = await Promise.all([1, 2].map(() => ra.sb.rpc("yc_send_message", { p_to: b.userId, p_origin_id: oid, p_body: "một lần thôi" })));
    const r3 = await ra.sb.rpc("yc_send_message", { p_to: b.userId, p_origin_id: oid, p_body: "một lần thôi" });
    expect(r1.data.id).toBe(r2.data.id);
    expect(r3.data).toEqual(r1.data);
    expect((await t.deps.db.query("SELECT count(*)::int AS n FROM app.messages")).rows[0].n).toBe(1);
  });

  it("lịch sử: tin 29 ngày còn đọc được; tin quá 30 ngày không trả dù job xóa chưa chạy; job xóa vật lý và ghi kết quả", async () => {
    const a = await registerUser(t, "alice"), b = await registerUser(t, "bob");
    await befriend(a, b);
    const ins = (body: string, days: number) => t.deps.db.query(
      "INSERT INTO app.messages(sender_id, recipient_id, origin_id, body, created_at) VALUES ($1,$2,$3,$4, now() - make_interval(days => $5))",
      [a.userId, b.userId, randomUUID(), body, days]);
    await ins("tin-29-ngày", 29); await ins("tin-31-ngày", 31);
    const rb = await connect(b);
    const h = await rb.sb.rpc("yc_history", {});
    expect(h.error).toBeNull();
    expect(h.data.map((m: any) => m.body)).toEqual(["tin-29-ngày"]);
    expect(h.data[0]).toMatchObject({ sender_id: a.userId, recipient_id: b.userId, delivered: false });
    const res = await runPurge(t.deps.db, systemClock);
    expect(res).toMatchObject({ ok: true, deleted: 1 });
    expect((await t.deps.db.query("SELECT ok, deleted FROM app.job_runs WHERE job='purge' ORDER BY id DESC LIMIT 1")).rows[0]).toEqual({ ok: true, deleted: "1" });
  });

  it("xác nhận đã chuyển: người nhận ack → người gửi nhận receipt; không ack được tin của người khác", async () => {
    const a = await registerUser(t, "alice"), b = await registerUser(t, "bob"), c = await registerUser(t, "carol");
    await befriend(a, b);
    const ra = await connect(a), rb = await connect(b), rc = await connect(c);
    await listenUser(ra, a.userId);
    const sent = (await ra.sb.rpc("yc_send_message", { p_to: b.userId, p_origin_id: randomUUID(), p_body: "đã nhận chưa?" })).data;
    expect((await rc.sb.rpc("yc_ack_delivered", { p_ids: [sent.id] })).data).toBe(0);
    expect((await rb.sb.rpc("yc_ack_delivered", { p_ids: [sent.id] })).data).toBe(1);
    const rcpt = await waitFor(() => ra.inbox.find((m) => m.event === "receipt"), 8000, "receipt");
    expect(rcpt!.payload).toMatchObject({ id: sent.id, originId: sent.originId, peer: b.userId });
  });

  it("đã xem: người nhận mở tin → người gửi nhận 'seen'; đang Ẩn thì người gửi KHÔNG bao giờ biết", async () => {
    const a = await registerUser(t, "alice"), b = await registerUser(t, "bob"), c = await registerUser(t, "carol");
    await befriend(a, b);
    const ra = await connect(a), rb = await connect(b), rc = await connect(c);
    await listenUser(ra, a.userId); await listenUser(rb, b.userId);
    const send = async (body: string) => (await ra.sb.rpc("yc_send_message", { p_to: b.userId, p_origin_id: randomUUID(), p_body: body })).data;
    const m1 = await send("xem chưa?");
    expect((await rc.sb.rpc("yc_ack_read", { p_ids: [m1.id] })).data).toBe(0); // không đánh dấu được tin của người khác
    expect((await rb.sb.rpc("yc_ack_read", { p_ids: [m1.id] })).data).toBe(1);
    const seen = await waitFor(() => ra.inbox.find((m) => m.event === "seen"), 8000, "seen");
    expect(seen!.payload).toMatchObject({ id: m1.id, originId: m1.originId, peer: b.userId });
    // máy khác của bob được báo để bỏ trạng thái chưa đọc
    await waitFor(() => rb.inbox.find((m) => m.event === "seen" && m.payload.self === true), 8000, "seen self");

    // Ẩn do client báo (p_hidden) và Ẩn theo nhịp tim: không có 'seen' cho người gửi
    const m2 = await send("đang ẩn à?");
    expect((await rb.sb.rpc("yc_ack_read", { p_ids: [m2.id], p_hidden: true })).data).toBe(1);
    await rb.sb.rpc("yc_heartbeat", { p_mode: "invisible" });
    const m3 = await send("vẫn ẩn?");
    expect((await rb.sb.rpc("yc_ack_read", { p_ids: [m3.id] })).data).toBe(1);
    await sleep(1500);
    expect(ra.inbox.filter((m) => m.event === "seen").map((m) => m.payload.id)).toEqual([m1.id]);
    // Lịch sử: người gửi chỉ thấy m1 đã xem; người nhận thấy cả 3 đã đọc (không còn "chưa đọc").
    const ha = (await ra.sb.rpc("yc_history", {})).data;
    expect(ha.map((m: any) => m.read)).toEqual([true, false, false]);
    const hb = (await rb.sb.rpc("yc_history", {})).data;
    expect(hb.map((m: any) => m.read)).toEqual([true, true, true]);
    // Sau này hết Ẩn cũng không lộ
    await rb.sb.rpc("yc_heartbeat", { p_mode: "online" });
    expect((await rb.sb.rpc("yc_ack_read", { p_ids: [m2.id, m3.id] })).data).toBe(0);
    expect((await ra.sb.rpc("yc_history", {})).data.map((m: any) => m.read)).toEqual([true, false, false]);
  });
});

describe("quyền trên Realtime (RLS realtime.messages)", () => {
  it("không vào được kênh user: của người khác; không tự phát broadcast giả mạo (tin/Buzz/sự kiện)", async () => {
    const a = await registerUser(t, "alice"), b = await registerUser(t, "bob");
    await befriend(a, b);
    const ra = await connect(a), rb = await connect(b);
    await listenUser(rb, b.userId);
    expect((await listenUser(ra, b.userId)).status).not.toBe("SUBSCRIBED");
    // a vào kênh của chính mình rồi thử phát buzz giả lên kênh của b qua REST broadcast
    const r = await fetch(`${process.env.YC_SUPABASE_URL}/realtime/v1/api/broadcast`, {
      method: "POST",
      headers: { apikey: process.env.YC_SUPABASE_PUBLISHABLE_KEY!, authorization: `Bearer ${(await ra.sb.auth.getSession()).data.session!.access_token}`, "content-type": "application/json" },
      body: JSON.stringify({ messages: [{ topic: `user:${b.userId}`, event: "buzz", payload: { from: a.userId }, private: true }] }),
    });
    expect(r.status).toBeLessThan(500);
    await sleep(1500);
    expect(rb.inbox.filter((m) => m.event === "buzz")).toEqual([]);
  });

  it("hiện diện: chỉ bạn bè nghe được; không ai track hộ người khác; Ẩn = không track nhưng vẫn nhận tin", async () => {
    const a = await registerUser(t, "alice"), b = await registerUser(t, "bob"), c = await registerUser(t, "carol");
    await befriend(a, b);
    const ra = await connect(a), rb = await connect(b), rc = await connect(c);
    const own = await presenceChannel(ra, a.userId);
    expect(own.status).toBe("SUBSCRIBED");
    expect(await own.ch.track({ mode: "busy", status: "Đang họp" })).toBe("ok");
    const friend = await presenceChannel(rb, a.userId);
    expect(friend.status).toBe("SUBSCRIBED");
    await waitFor(() => presenceOf(friend.ch).some((p) => p.mode === "busy" && p.status === "Đang họp"), 8000, "bob thấy alice Bận");
    // carol không phải bạn: không nghe được
    expect((await presenceChannel(rc, a.userId)).status).not.toBe("SUBSCRIBED");
    // bob không track hộ alice được
    const fake = await friend.ch.track({ mode: "online" });
    await sleep(1000);
    expect(fake).not.toBe("ok");
    expect(presenceOf(friend.ch).every((p) => p.mode !== "online")).toBe(true);
    // alice chuyển Ẩn: rút presence → bob thấy offline, nhưng alice vẫn nhận tin của bob
    await listenUser(ra, a.userId);
    await own.ch.untrack();
    await waitFor(() => presenceOf(friend.ch).length === 0, 8000, "alice biến mất khỏi presence");
    await rb.sb.rpc("yc_send_message", { p_to: a.userId, p_origin_id: randomUUID(), p_body: "có ai không?" });
    await waitFor(() => ra.inbox.find((m) => m.event === "message"), 8000, "alice Ẩn vẫn nhận tin");
  });

  it("xóa bạn: không nghe hiện diện, không nhắn được nữa", async () => {
    const a = await registerUser(t, "alice"), b = await registerUser(t, "bob");
    await befriend(a, b);
    await api(t, "DELETE", `/v1/friends/${b.userId}`, undefined, a.token);
    const rb = await connect(b);
    expect((await presenceChannel(rb, a.userId)).status).not.toBe("SUBSCRIBED");
    expect((await rb.sb.rpc("yc_send_message", { p_to: a.userId, p_origin_id: randomUUID(), p_body: "x" })).error?.message).toBe("NOT_FRIENDS");
  });
});

describe("phiên và Buzz", () => {
  it("đăng xuất / khôi phục mật khẩu: JWT Supabase còn hạn cũng mất quyền ngay (RPC + vào kênh)", async () => {
    const a = await registerUser(t, "alice"), b = await registerUser(t, "bob");
    await befriend(a, b);
    const ra = await connect(a);
    expect((await ra.sb.rpc("yc_heartbeat", { p_mode: "online" })).error).toBeNull();
    expect((await api(t, "POST", "/v1/auth/logout", {}, a.token)).status).toBe(204);
    expect((await ra.sb.rpc("yc_send_message", { p_to: b.userId, p_origin_id: randomUUID(), p_body: "x" })).error?.message).toBe("UNAUTHENTICATED");
    expect((await listenUser(ra, a.userId)).status).not.toBe("SUBSCRIBED");
    // anon (không đăng nhập) không gọi được RPC
    const anon = createClient(process.env.YC_SUPABASE_URL!, process.env.YC_SUPABASE_PUBLISHABLE_KEY!, { auth: { persistSession: false } });
    expect((await anon.rpc("yc_history", {})).error).not.toBeNull();
  });

  it("Buzz: nhịp tim Online → nhận đúng một Buzz có id và hạn; Ẩn → 409 giống offline, không nhận gì", async () => {
    const a = await registerUser(t, "alice"), b = await registerUser(t, "bob");
    await befriend(a, b);
    const rb = await connect(b);
    await listenUser(rb, b.userId);
    expect((await rb.sb.rpc("yc_heartbeat", { p_mode: "online" })).error).toBeNull();
    const ok = await api(t, "POST", "/v1/buzz", { toUserId: b.userId }, a.token);
    expect(ok.status).toBe(202);
    const bz = await waitFor(() => rb.inbox.find((m) => m.event === "buzz"), 8000, "buzz");
    expect(bz!.payload).toMatchObject({ from: a.userId, id: ok.body.buzzId, expires: ok.body.expiresAt });
    await sleep(10_500); // giới hạn 1 lần/10 giây mỗi cặp (đồng hồ thật)
    await rb.sb.rpc("yc_heartbeat", { p_mode: "invisible" });
    const hidden = await api(t, "POST", "/v1/buzz", { toUserId: b.userId }, a.token);
    expect(hidden.status).toBe(409);
    expect(hidden.body.error.code).toBe("RECIPIENT_UNAVAILABLE");
    await sleep(800);
    expect(rb.inbox.filter((m) => m.event === "buzz")).toHaveLength(1);
  }, 30000);
});
