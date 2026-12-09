// Ảnh đại diện, ảnh trong chat (API), kiểu chữ và tín hiệu cuộc gọi (RPC). Yêu cầu chủ dự án 2026-12-09.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { makeTestApp, resetDb, api, registerUser, type TestApp } from "./helpers.ts";
import { systemClock } from "../src/clock.ts";
// @ts-expect-error tệp JS không có khai báo kiểu
import { fakePng, fakeJpeg } from "../../../packages/contracts/test/fixtures.js";

let t: TestApp;
const clients: SupabaseClient[] = [];
beforeEach(async () => { await resetDb(); t = await makeTestApp({ clock: systemClock }); });
afterEach(async () => { for (const c of clients.splice(0)) c.realtime.disconnect(); await t.close(); });

type User = { userId: string; token: string };
async function befriend(a: User, b: User) {
  const r = await api(t, "POST", "/v1/friend-requests", { toUserId: b.userId }, a.token);
  await api(t, "POST", `/v1/friend-requests/${r.body.requestId}/accept`, {}, b.token);
}
async function rpcClient(u: User) {
  const s = (await api(t, "POST", "/v1/realtime/session", {}, u.token)).body;
  const sb = createClient(s.url, s.publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
  await sb.auth.setSession({ access_token: s.accessToken, refresh_token: s.refreshToken });
  clients.push(sb);
  return sb;
}
const b64 = (u8: Uint8Array) => Buffer.from(u8).toString("base64");

describe("ảnh đại diện", () => {
  it("đặt ảnh 256×256 → bạn bè thấy avatarVersion trong danh bạ, tải được ảnh; người lạ không tải được; xóa được", async () => {
    const a = await registerUser(t, "alice"), b = await registerUser(t, "bob"), c = await registerUser(t, "carol");
    await befriend(a, b);
    const img = fakeJpeg(256, 256, 500);
    const put = await api(t, "PUT", "/v1/me/avatar", { data: b64(img) }, a.token);
    expect(put.status).toBe(200);
    expect(put.body.avatarVersion).toMatch(/^\d+$/);
    expect((await api(t, "GET", "/v1/me", undefined, a.token)).body.avatarVersion).toBe(put.body.avatarVersion);
    const contacts = (await api(t, "GET", "/v1/contacts", undefined, b.token)).body.groups[0].contacts;
    expect(contacts).toMatchObject([{ userId: a.userId, avatarVersion: put.body.avatarVersion }]);
    // bạn bè được báo để tải lại danh bạ
    expect((await t.events(b.userId, "event")).map((e) => e.payload.type)).toContain("contacts.changed");

    const got = await api(t, "GET", `/v1/users/${a.userId}/avatar`, undefined, b.token);
    expect(got.status).toBe(200);
    expect(got.body).toMatchObject({ mime: "image/jpeg", avatarVersion: put.body.avatarVersion });
    expect(Buffer.from(got.body.data, "base64").equals(Buffer.from(img))).toBe(true);
    expect((await api(t, "GET", `/v1/users/${a.userId}/avatar`, undefined, a.token)).status).toBe(200);
    expect((await api(t, "GET", `/v1/users/${a.userId}/avatar`, undefined, c.token)).status).toBe(404);

    expect((await api(t, "DELETE", "/v1/me/avatar", undefined, a.token)).status).toBe(204);
    expect((await api(t, "GET", "/v1/me", undefined, a.token)).body.avatarVersion).toBeNull();
    expect((await api(t, "GET", `/v1/users/${a.userId}/avatar`, undefined, b.token)).status).toBe(404);
  });

  it("từ chối ảnh sai kích thước, không phải JPEG/PNG, quá lớn, base64 hỏng", async () => {
    const a = await registerUser(t, "alice");
    const bad = async (data: string) => (await api(t, "PUT", "/v1/me/avatar", { data }, a.token)).status;
    expect(await bad(b64(fakePng(512, 512)))).toBe(400);
    expect(await bad(b64(fakePng(256, 255)))).toBe(400);
    expect(await bad(b64(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>")))).toBe(400);
    expect(await bad("không-phải-base64!!")).toBe(400);
    expect(await bad(b64(fakePng(256, 256, 250_000)))).toBe(413);
    expect(await bad(b64(fakePng(256, 256)))).toBe(200);
    expect((await api(t, "PUT", "/v1/me/avatar", { data: b64(fakePng(256, 256)) })).status).toBe(401);
  });
});

describe("ảnh trong chat", () => {
  it("gửi ảnh ≤ 640×480 cho bạn: lưu, phát realtime (không kèm dữ liệu ảnh), chống trùng; hai bên tải được ảnh qua RPC, người lạ không", async () => {
    const a = await registerUser(t, "alice"), b = await registerUser(t, "bob"), c = await registerUser(t, "carol");
    await befriend(a, b);
    const img = fakeJpeg(640, 360, 2000);
    const originId = randomUUID();
    const r = await api(t, "POST", "/v1/messages/image", { toUserId: b.userId, originId, data: b64(img), caption: "ảnh nè" }, a.token);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ originId });
    const again = await api(t, "POST", "/v1/messages/image", { toUserId: b.userId, originId, data: b64(img) }, a.token);
    expect(again.body.id).toBe(r.body.id);
    expect((await t.deps.db.query("SELECT count(*)::int n FROM app.message_images")).rows[0].n).toBe(1);

    const ev = (await t.events(b.userId, "message"))[0].payload;
    expect(ev).toMatchObject({ id: r.body.id, kind: "image", body: "ảnh nè", image: { mime: "image/jpeg", width: 640, height: 360, bytes: img.length } });
    expect(JSON.stringify(ev)).not.toContain(b64(img).slice(0, 40));

    const sa = await rpcClient(a), sbb = await rpcClient(b), sc = await rpcClient(c);
    const hist = await sbb.rpc("yc_history", {});
    expect(hist.data[0]).toMatchObject({ kind: "image", image: { width: 640, height: 360 }, body: "ảnh nè" });
    for (const s of [sa, sbb]) {
      const g = await s.rpc("yc_message_image", { p_id: r.body.id });
      expect(g.error).toBeNull();
      expect(g.data.mime).toBe("image/jpeg");
      expect(Buffer.from(g.data.data, "base64").equals(Buffer.from(img))).toBe(true);
    }
    expect((await sc.rpc("yc_message_image", { p_id: r.body.id })).error?.message).toBe("NOT_FOUND");
  });

  it("từ chối ảnh lớn hơn 640×480, quá dung lượng, gửi cho người lạ", async () => {
    const a = await registerUser(t, "alice"), b = await registerUser(t, "bob"), c = await registerUser(t, "carol");
    await befriend(a, b);
    const send = async (to: string, img: Uint8Array) => (await api(t, "POST", "/v1/messages/image", { toUserId: to, originId: randomUUID(), data: b64(img) }, a.token)).status;
    expect(await send(b.userId, fakeJpeg(641, 480))).toBe(400);
    expect(await send(b.userId, fakePng(640, 481))).toBe(400);
    expect(await send(b.userId, fakePng(100, 100, 450_000))).toBe(413);
    expect(await send(c.userId, fakePng(100, 100))).toBe(403);
    expect(await send(b.userId, fakePng(480, 480))).toBe(201);
  });
});

describe("kiểu chữ trong tin nhắn", () => {
  it("yc_send_message lưu kiểu chữ đã chuẩn hóa, gửi kèm realtime và lịch sử; client cũ (3 tham số) vẫn gửi được", async () => {
    const a = await registerUser(t, "alice"), b = await registerUser(t, "bob");
    await befriend(a, b);
    const sa = await rpcClient(a);
    const styled = await sa.rpc("yc_send_message", { p_to: b.userId, p_origin_id: randomUUID(), p_body: "chữ đỏ",
      p_style: { font: "Comic Sans MS", size: 14, color: "#FF0000", bold: true, italic: false, evil: "x", underline: "yes" } });
    expect(styled.error).toBeNull();
    const old = await sa.rpc("yc_send_message", { p_to: b.userId, p_origin_id: randomUUID(), p_body: "client cũ" });
    expect(old.error).toBeNull();
    const bad = await sa.rpc("yc_send_message", { p_to: b.userId, p_origin_id: randomUUID(), p_body: "lạ", p_style: { font: "x;}body{display:none", size: 99, color: "red" } });
    expect(bad.error).toBeNull();
    const ev = (await t.events(b.userId, "message")).map((e) => e.payload);
    expect(ev.map((p) => p.style)).toEqual([{ font: "Comic Sans MS", size: 14, color: "#ff0000", bold: true }, null, null]);
    expect(ev.map((p) => p.kind)).toEqual(["text", "text", "text"]);
    const h = (await sa.rpc("yc_history", {})).data;
    expect(h[0].style).toEqual({ font: "Comic Sans MS", size: 14, color: "#ff0000", bold: true });
    // tin văn bản rỗng vẫn bị chặn như cũ
    expect((await sa.rpc("yc_send_message", { p_to: b.userId, p_origin_id: randomUUID(), p_body: "  " })).error?.message).toBe("INVALID_INPUT");
  });
});

describe("tín hiệu cuộc gọi", () => {
  it("chỉ chuyển tiếp giữa bạn bè, đúng loại; nghe/từ chối báo về các máy khác của chính mình", async () => {
    const a = await registerUser(t, "alice"), b = await registerUser(t, "bob"), c = await registerUser(t, "carol");
    await befriend(a, b);
    const sa = await rpcClient(a), sbb = await rpcClient(b), sc = await rpcClient(c);
    const callId = randomUUID();
    expect((await sa.rpc("yc_call_signal", { p_to: b.userId, p_call_id: callId, p_kind: "invite", p_data: { sdp: "v=0", video: true } })).error).toBeNull();
    expect((await sbb.rpc("yc_call_signal", { p_to: a.userId, p_call_id: callId, p_kind: "accept", p_data: { sdp: "v=0 answer", device: "d1" } })).error).toBeNull();
    const toB = (await t.events(b.userId, "call")).map((e) => e.payload);
    expect(toB).toMatchObject([
      { from: a.userId, callId, kind: "invite", data: { sdp: "v=0", video: true } },
      { from: b.userId, callId, kind: "accept", data: { sdp: "v=0 answer", device: "d1" }, self: true, peer: a.userId },
    ]);
    expect((await t.events(a.userId, "call")).map((e) => e.payload.kind)).toEqual(["accept"]);

    expect((await sc.rpc("yc_call_signal", { p_to: a.userId, p_call_id: randomUUID(), p_kind: "invite", p_data: {} })).error?.message).toBe("NOT_FRIENDS");
    expect((await sa.rpc("yc_call_signal", { p_to: b.userId, p_call_id: callId, p_kind: "message", p_data: {} })).error?.message).toBe("INVALID_INPUT");
    expect((await sa.rpc("yc_call_signal", { p_to: b.userId, p_call_id: "x", p_kind: "end", p_data: {} })).error?.message).toBe("INVALID_INPUT");
    expect((await sa.rpc("yc_call_signal", { p_to: b.userId, p_call_id: callId, p_kind: "ice", p_data: { big: "x".repeat(20_000) } })).error?.message).toBe("INVALID_INPUT");
  });
});
