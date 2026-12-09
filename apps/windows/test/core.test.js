import { test } from "node:test";
import assert from "node:assert/strict";
import { presenceForMode, presenceFromMetas, decideBuzzEffect, MessageStore } from "../core/model.js";

const S = { buzzVibrate: true, buzzSound: true, reduceMotion: false };
const now = 1_000_000;

test("hiện diện: Ẩn không track; dữ liệu từ máy bạn bè được lọc (mode hợp lệ, status ≤140); nhiều máy lấy trạng thái sẵn sàng nhất", () => {
  assert.equal(presenceForMode("invisible"), null);
  assert.deepEqual(presenceForMode("busy", "Đang họp"), { mode: "busy", status: "Đang họp" });
  assert.equal(presenceForMode("online", "x".repeat(200)).status.length, 140);
  assert.throws(() => presenceForMode("offline"));
  assert.deepEqual(presenceFromMetas([]), { mode: "offline", statusText: "" });
  assert.deepEqual(presenceFromMetas([{ mode: "away", status: "a" }, { mode: "busy", status: "b" }]), { mode: "busy", statusText: "b" });
  assert.deepEqual(presenceFromMetas([{ mode: "admin" }, { mode: "online", status: 5 }]), { mode: "online", statusText: "" });
  assert.equal(presenceFromMetas([{ mode: "online", status: "y".repeat(500) }]).statusText.length, 140);
});

test("Buzz: cửa sổ đang hiện → rung một lần, không thông báo", () => {
  assert.deepEqual(decideBuzzEffect({ nowMs: now, expiresAtMs: now + 5000, window: { visible: true, minimized: false }, settings: S }),
    { accept: true, open: false, shake: true, notify: false, sound: true, flash: false });
});
test("Buzz: cửa sổ thu nhỏ → chỉ thông báo, không rung, không bung ra (thiết kế §3.5)", () => {
  const r = decideBuzzEffect({ nowMs: now, expiresAtMs: now + 5000, window: { visible: true, minimized: true }, settings: S });
  assert.equal(r.shake, false); assert.equal(r.notify, true); assert.equal(r.open, false);
});
test("Buzz: chưa mở cửa sổ chat → tự mở cửa sổ và rung (yêu cầu chủ dự án 2026-11-20)", () => {
  const r = decideBuzzEffect({ nowMs: now, expiresAtMs: now + 5000, window: null, settings: S });
  assert.deepEqual(r, { accept: true, open: true, shake: true, notify: false, sound: true, flash: false });
});
test("Buzz: chưa mở + giảm chuyển động → mở cửa sổ, nhấp nháy thay rung", () => {
  const r = decideBuzzEffect({ nowMs: now, expiresAtMs: now + 5000, window: null, settings: { ...S, reduceMotion: true } });
  assert.equal(r.open, true); assert.equal(r.shake, false); assert.equal(r.flash, true);
});
test("Buzz: chưa mở + tắt tự mở cửa sổ → chỉ thông báo như cũ", () => {
  const r = decideBuzzEffect({ nowMs: now, expiresAtMs: now + 5000, window: null, settings: { ...S, autoOpenChat: false } });
  assert.equal(r.open, false); assert.equal(r.shake, false); assert.equal(r.notify, true);
});
test("Buzz: quá hạn (nhận trễ sau reconnect) → bỏ qua hoàn toàn", () => {
  const r = decideBuzzEffect({ nowMs: now + 5000, expiresAtMs: now + 5000, window: { visible: true, minimized: false }, settings: S });
  assert.deepEqual(r, { accept: false, open: false, shake: false, notify: false, sound: false });
});
test("Buzz: giảm chuyển động / tắt rung / tắt âm thanh", () => {
  const w = { visible: true, minimized: false };
  const rm = decideBuzzEffect({ nowMs: now, expiresAtMs: now + 5000, window: w, settings: { ...S, reduceMotion: true } });
  assert.equal(rm.shake, false); assert.equal(rm.flash, true);
  assert.equal(decideBuzzEffect({ nowMs: now, expiresAtMs: now + 5000, window: w, settings: { ...S, buzzVibrate: false } }).shake, false);
  assert.equal(decideBuzzEffect({ nowMs: now, expiresAtMs: now + 5000, window: w, settings: { ...S, buzzSound: false } }).sound, false);
});

test("MessageStore: chống trùng theo originId và stanzaId, cập nhật trạng thái tiến lên", () => {
  const s = new MessageStore(30);
  s.upsert({ peer: "p", originId: "o1", dir: "out", body: "hi", status: "sending" }, now);
  s.upsert({ peer: "p", originId: "o1", stanzaId: "s1", ts: now, status: "stored" }, now);
  s.upsert({ peer: "p", originId: "o1", status: "sending" }, now); // không lùi trạng thái
  s.upsert({ peer: "p", stanzaId: "s1", originId: "o1", ts: now }, now); // bản từ MAM
  assert.equal(s.list("p").length, 1);
  assert.equal(s.list("p")[0].status, "stored");
  s.upsert({ peer: "p", originId: "o1", status: "delivered" }, now);
  assert.equal(s.list("p")[0].status, "delivered");
});

test("MessageStore: tin 29 ngày giữ, đúng 30 ngày và quá 30 ngày bị xóa; không nhận tin đã quá hạn", () => {
  const D = 86_400_000, s = new MessageStore(30), t = 100 * D;
  s.upsert({ peer: "p", originId: "a", ts: t - 29 * D, body: "29" }, t);
  s.upsert({ peer: "p", originId: "b", ts: t - 10 * D, body: "10" }, t);
  assert.equal(s.upsert({ peer: "p", originId: "c", ts: t - 31 * D, body: "31" }, t).added, false);
  assert.equal(s.sweep(t + 1 * D), 1); // tin 29 ngày giờ là 30 ngày
  assert.deepEqual(s.list("p").map((m) => m.body), ["10"]);
  assert.equal(s.sweep(t + 20 * D), 1);
  assert.deepEqual(s.list("p"), []);
});

test("MessageStore: sắp xếp theo giờ server; tin đang gửi (chưa có ts) nằm cuối", () => {
  const s = new MessageStore(30);
  s.upsert({ peer: "p", originId: "x", dir: "out", body: "đang gửi", status: "sending" }, now);
  s.upsert({ peer: "p", originId: "b", ts: now - 10, body: "sau" }, now);
  s.upsert({ peer: "p", originId: "a", ts: now - 20, body: "trước" }, now);
  assert.deepEqual(s.list("p").map((m) => m.body), ["trước", "sau", "đang gửi"]);
  assert.equal(s.pending().length, 1);
});

import { mergeSettings, assertSecureEndpoint } from "../core/model.js";

test("cài đặt: insecureTls chỉ lấy từ biến môi trường, không bao giờ từ tệp đã lưu", () => {
  const saved = { insecureTls: true, buzzSound: false, apiBase: "https://chat.example.vn" };
  assert.equal(mergeSettings(saved, {}).insecureTls, false);
  assert.equal(mergeSettings(saved, { YC_DEV_INSECURE_TLS: "1" }).insecureTls, true);
  assert.equal(mergeSettings(saved, {}).buzzSound, false);
  assert.equal(mergeSettings(saved, { YC_API_BASE: "http://127.0.0.1:8080" }).apiBase, "http://127.0.0.1:8080");
  assert.equal("insecureTls" in mergeSettings.persistable({ insecureTls: true, buzzSound: true }), false);
});

test("đầu mối mạng: bắt buộc mã hóa trừ máy local hoặc chế độ dev", () => {
  assert.doesNotThrow(() => assertSecureEndpoint("https://chat.example.vn", false));
  assert.doesNotThrow(() => assertSecureEndpoint("wss://abcd.supabase.co/realtime/v1", false));
  assert.doesNotThrow(() => assertSecureEndpoint("http://127.0.0.1:8080", false));
  assert.doesNotThrow(() => assertSecureEndpoint("http://localhost:8080", false));
  assert.throws(() => assertSecureEndpoint("http://chat.example.vn", false), /mã hóa/);
  assert.doesNotThrow(() => assertSecureEndpoint("https://abcd.supabase.co", false));
  assert.throws(() => assertSecureEndpoint("ws://abcd.supabase.co", false), /mã hóa/);
});

import { ChatCore } from "../core/chat-core.js";

test("địa chỉ máy chủ sai (trả HTML) → thông báo dễ hiểu, không lộ lỗi JSON", async () => {
  const fetchImpl = async () => new Response("<!doctype html><html><head></head></html>", { status: 200, headers: { "content-type": "text/html" } });
  const c = new ChatCore({ apiBase: "http://127.0.0.1:8080", fetchImpl });
  await assert.rejects(c.registerStart("X", "email", "a@b.c"), (e) => {
    assert.equal(e.code, "BAD_SERVER");
    assert.match(e.message, /127\.0\.0\.1:8080/);
    assert.match(e.message, /quản trị viên/);
    assert.doesNotMatch(e.message, /mục "Máy chủ"/);
    assert.doesNotMatch(e.message, /Unexpected token|JSON/);
    return true;
  });
});

test("không kết nối được máy chủ → thông báo dễ hiểu", async () => {
  const fetchImpl = async () => { throw new TypeError("fetch failed"); };
  const c = new ChatCore({ apiBase: "http://127.0.0.1:9", fetchImpl });
  await assert.rejects(c.login("a", "b"), (e) => {
    assert.equal(e.code, "NETWORK");
    assert.match(e.message, /Không kết nối được/);
    return true;
  });
});

import { decideIncomingMessage } from "../core/model.js";

test("tin nhắn đến: chưa mở cửa sổ → tự mở; đã mở → không mở thêm; thu nhỏ/không focus → nhấp nháy; tắt tùy chọn → không mở", () => {
  assert.deepEqual(decideIncomingMessage({ window: null, settings: S }), { open: true, flash: false });
  assert.deepEqual(decideIncomingMessage({ window: { visible: true, minimized: false, focused: true }, settings: S }), { open: false, flash: false });
  assert.deepEqual(decideIncomingMessage({ window: { visible: true, minimized: false, focused: false }, settings: S }), { open: false, flash: true });
  assert.deepEqual(decideIncomingMessage({ window: { visible: true, minimized: true, focused: false }, settings: S }), { open: false, flash: true });
  assert.deepEqual(decideIncomingMessage({ window: null, settings: { ...S, autoOpenChat: false } }), { open: false, flash: false });
});

test("ChatCore: chỉ tin đến TRỰC TIẾP phát 'incoming-message'; tin từ đồng bộ lịch sử thì không", async () => {
  const me = "11111111-1111-1111-1111-111111111111", peer = "22222222-2222-2222-2222-222222222222";
  const c = new ChatCore({ apiBase: "http://127.0.0.1:1" });
  c.me = { userId: me };
  const got = [];
  c.on("incoming-message", (e) => got.push(e));
  const msg = { id: "m1", from: peer, to: me, originId: "o1", body: "chào", ts: new Date().toISOString() };
  c.onBroadcast("message", msg);
  assert.deepEqual(got, [{ peer }]);
  c.onBroadcast("message", msg);
  assert.equal(got.length, 1, "bản trùng không mở lại cửa sổ");
  c.sb = { rpc: async (name) => name === "yc_history"
    ? { data: [{ id: "m2", sender_id: peer, recipient_id: me, origin_id: "o2", body: "cũ", ts: new Date().toISOString(), delivered: false }], error: null }
    : { data: 0, error: null } };
  await c.syncHistory();
  assert.equal(c.conversation(peer).length, 2);
  assert.equal(got.length, 1, "tin lịch sử không bật cửa sổ");
  // tin mình gửi từ máy khác: hiện ở đúng cuộc trò chuyện, không bật cửa sổ
  c.onBroadcast("message", { id: "m3", from: me, to: peer, originId: "o3", body: "từ máy khác", ts: new Date().toISOString() });
  assert.equal(c.conversation(peer).find((m) => m.originId === "o3").dir, "out");
  assert.equal(got.length, 1);
});

test("ChatCore: đang Ẩn thì không gửi xác nhận đã chuyển; sự kiện session.revoked → session-expired", () => {
  const c = new ChatCore({ apiBase: "http://127.0.0.1:1" });
  c.me = { userId: "11111111-1111-1111-1111-111111111111" };
  const calls = [];
  c.sb = { rpc: (name, args) => { calls.push([name, args]); return Promise.resolve({ data: 1, error: null }); } };
  c.mode = "invisible";
  c.onBroadcast("message", { id: "m1", from: "22222222-2222-2222-2222-222222222222", to: c.me.userId, originId: "o1", body: "x", ts: new Date().toISOString() });
  assert.deepEqual(calls, []);
  c.mode = "online";
  c.onBroadcast("message", { id: "m2", from: "22222222-2222-2222-2222-222222222222", to: c.me.userId, originId: "o2", body: "y", ts: new Date().toISOString() });
  assert.deepEqual(calls, [["yc_ack_delivered", { p_ids: ["m2"] }]]);
  let expired = 0;
  c.on("session-expired", () => expired++);
  c.onBroadcast("event", { type: "session.revoked" });
  assert.equal(expired, 1);
});

test("chế độ bỏ kiểm tra chứng chỉ (dev/dùng thử) CHỈ áp dụng cho máy chủ trên chính máy này", () => {
  assert.doesNotThrow(() => assertSecureEndpoint("http://127.0.0.1:54321", true));
  assert.doesNotThrow(() => assertSecureEndpoint("http://localhost:8090", true));
  assert.throws(() => assertSecureEndpoint("https://chat.example.vn", true), /chỉ dùng cho máy chủ trên chính máy này/);
  assert.throws(() => assertSecureEndpoint("https://10.0.0.5", true), /chỉ dùng cho máy chủ trên chính máy này/);
  assert.throws(() => new ChatCore({ apiBase: "https://chat.example.vn", insecureTls: true }), /chỉ dùng cho máy chủ trên chính máy này/);
});

test("địa chỉ máy chủ: lấy từ cấu hình cài sẵn của bản build; bỏ qua giá trị cũ trong settings.json; biến môi trường (lối tắt dùng thử) ghi đè được", () => {
  const defaults = { apiBase: "https://chat.zahu.example" };
  assert.equal(mergeSettings({ apiBase: "http://127.0.0.1:8080" }, {}, defaults).apiBase, "https://chat.zahu.example");
  assert.equal(mergeSettings({}, { YC_API_BASE: "http://127.0.0.1:8090" }, defaults).apiBase, "http://127.0.0.1:8090");
  assert.equal("apiBase" in mergeSettings.persistable({ apiBase: "x", buzzSound: true }), false);
});

test("kiểu chữ mặc định được lưu cùng cài đặt; giá trị lạ trong tệp cài đặt bị chuẩn hóa", async () => {
  const { normalizeTextStyle } = await import("../core/model.js");
  const s = mergeSettings({ textStyle: { font: "Comic Sans MS", size: 14, color: "#FF0000", bold: true } }, {});
  assert.deepEqual(s.textStyle, { font: "Comic Sans MS", size: 14, color: "#ff0000", bold: true, italic: false, underline: false });
  assert.deepEqual(mergeSettings.persistable(s).textStyle, s.textStyle);
  assert.deepEqual(mergeSettings({}, {}).textStyle, { font: "Segoe UI", size: 10, color: "#000000", bold: false, italic: false, underline: false });
  assert.deepEqual(normalizeTextStyle({ font: "Wingdings;}", size: 72, color: "javascript:", underline: 1 }),
    { font: "Segoe UI", size: 10, color: "#000000", bold: false, italic: false, underline: false });
});

test("tin chưa đọc: tin đến làm nick in đậm (unread>0); mở xem → báo 'đã xem'; xem trên máy khác → hết chưa đọc", async () => {
  const me = "11111111-1111-1111-1111-111111111111", peer = "22222222-2222-2222-2222-222222222222";
  const c = new ChatCore({ apiBase: "http://127.0.0.1:1" });
  c.me = { userId: me };
  c.contacts = { groups: [{ groupId: "g", name: "Bạn bè", isDefault: true, contacts: [{ userId: peer, nick: "binh" }] }] };
  const calls = [];
  c.sb = { rpc: (name, args) => { calls.push([name, args]); return Promise.resolve({ data: 1, error: null }); } };
  c.online = true;
  const unreadOf = () => c.contactsView().groups[0].contacts[0].unread;
  c.onBroadcast("message", { id: "m1", from: peer, to: me, originId: "o1", body: "a", ts: new Date().toISOString() });
  c.onBroadcast("message", { id: "m2", from: peer, to: me, originId: "o2", body: "b", ts: new Date().toISOString() });
  assert.equal(unreadOf(), 2);
  assert.equal(c.markRead(peer), 2);
  assert.equal(unreadOf(), 0);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(calls.filter(([n]) => n === "yc_ack_read"), [["yc_ack_read", { p_ids: ["m1", "m2"], p_hidden: false }]]);
  // đã xem trên máy khác của mình
  c.onBroadcast("message", { id: "m3", from: peer, to: me, originId: "o3", body: "c", ts: new Date().toISOString() });
  assert.equal(unreadOf(), 1);
  c.onBroadcast("seen", { id: "m3", originId: "o3", peer, self: true });
  assert.equal(unreadOf(), 0);
});

test("đang Ẩn: mở xem tin vẫn bỏ chưa đọc nhưng báo server là Ẩn (người gửi không thấy 'đã xem')", async () => {
  const me = "11111111-1111-1111-1111-111111111111", peer = "22222222-2222-2222-2222-222222222222";
  const c = new ChatCore({ apiBase: "http://127.0.0.1:1" });
  c.me = { userId: me };
  const calls = [];
  c.sb = { rpc: (name, args) => { calls.push([name, args]); return Promise.resolve({ data: 1, error: null }); } };
  c.online = true; c.mode = "invisible";
  c.onBroadcast("message", { id: "m1", from: peer, to: me, originId: "o1", body: "a", ts: new Date().toISOString() });
  c.markRead(peer);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(calls, [["yc_ack_read", { p_ids: ["m1"], p_hidden: true }]]);
  assert.equal(c.unreadCount(peer), 0);
});

test("người gửi: sự kiện 'seen' → tin chuyển 'read' (không lùi về delivered); lịch sử mang cờ read", async () => {
  const me = "11111111-1111-1111-1111-111111111111", peer = "22222222-2222-2222-2222-222222222222";
  const c = new ChatCore({ apiBase: "http://127.0.0.1:1" });
  c.me = { userId: me };
  c.onBroadcast("message", { id: "m1", from: me, to: peer, originId: "o1", body: "x", ts: new Date().toISOString() });
  c.onBroadcast("seen", { id: "m1", originId: "o1", peer });
  assert.equal(c.conversation(peer)[0].status, "read");
  c.onBroadcast("receipt", { id: "m1", originId: "o1", peer });
  assert.equal(c.conversation(peer)[0].status, "read");
  c.sb = { rpc: async (name) => name === "yc_history"
    ? { data: [
      { id: "m2", sender_id: me, recipient_id: peer, origin_id: "o2", body: "y", ts: new Date().toISOString(), delivered: true, read: true },
      { id: "m3", sender_id: peer, recipient_id: me, origin_id: "o3", body: "z", ts: new Date().toISOString(), delivered: true, read: false },
      { id: "m4", sender_id: peer, recipient_id: me, origin_id: "o4", body: "w", ts: new Date().toISOString(), delivered: true, read: true },
    ], error: null }
    : { data: 0, error: null } };
  await c.syncHistory();
  assert.equal(c.conversation(peer).find((m) => m.originId === "o2").status, "read");
  assert.equal(c.unreadCount(peer), 1);
});

test("cài đặt đăng nhập: ghi nhớ nick, tự động đăng nhập, đăng nhập ẩn được lưu", () => {
  const d = mergeSettings({}, {});
  assert.equal(d.rememberId, true); assert.equal(d.signInInvisible, false);
  const s = mergeSettings({ rememberId: false, signInInvisible: true, rememberMe: false }, {});
  assert.deepEqual([s.rememberId, s.signInInvisible, s.rememberMe], [false, true, false]);
  assert.equal(mergeSettings.persistable(s).signInInvisible, true);
});

test("presence: tự giới hạn 4 lần track/untrack mỗi 30 giây (server Supabase đóng kênh nếu vượt 5 lần)", () => {
  const c = new ChatCore({ apiBase: "http://127.0.0.1:1" });
  const t0 = 1_000_000;
  for (let i = 0; i < 4; i++) { assert.equal(c.presenceWaitMs(t0 + i * 1000), 0); c.presenceCalls.push(t0 + i * 1000); }
  const w = c.presenceWaitMs(t0 + 4000);
  assert.ok(w > 25_000 && w <= 26_050, `phải chờ tới khi lần đầu ra khỏi cửa sổ, được ${w}`);
  assert.equal(c.presenceWaitMs(t0 + 30_001), 0);
});
