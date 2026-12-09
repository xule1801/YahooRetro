// Kiểm thử phần logic thuần của bản di động (chạy bằng node --test, không cần thiết bị).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { toNativeRequest, fromNativeResponse, nativeFetch } from "../src/native-fetch.js";
import { injectMobile } from "../scripts/inject.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));

test("toNativeRequest: JSON body → đối tượng, giữ header, chỉ https", () => {
  const r = toNativeRequest("https://api.example.com/v1/auth/login", {
    method: "post", headers: { "content-type": "application/json", authorization: "Bearer x" }, body: JSON.stringify({ a: 1, s: "Tài liệu" }),
  });
  assert.equal(r.method, "POST");
  assert.equal(r.url, "https://api.example.com/v1/auth/login");
  assert.deepEqual(r.data, { a: 1, s: "Tài liệu" });
  assert.equal(r.headers.authorization, "Bearer x");
  assert.equal(r.responseType, "text");
  assert.equal(toNativeRequest("https://a.b/x").data, undefined);
  // POST/DELETE không body (vd. /v1/realtime/session, xóa bạn): phải gửi JSON {} — Android tự gắn content-type form → API trả 400.
  for (const method of ["POST", "DELETE", "PUT", "PATCH"]) {
    const n = toNativeRequest("https://a.b/v1/realtime/session", { method, headers: { authorization: "Bearer t" } });
    assert.deepEqual(n.data, {}, method);
    assert.equal(n.headers["content-type"], "application/json", method);
    assert.equal(n.headers.authorization, "Bearer t");
  }
  assert.throws(() => toNativeRequest("http://evil.example.com/x"), /không mã hóa/);
  assert.doesNotThrow(() => toNativeRequest("http://10.0.2.2:8090/x")); // máy ảo Android → máy phát triển
});

test("fromNativeResponse: ok/status/text như Response", async () => {
  const ok = fromNativeResponse({ status: 200, data: '{"x":1}' });
  assert.equal(ok.ok, true);
  assert.deepEqual(JSON.parse(await ok.text()), { x: 1 });
  const obj = fromNativeResponse({ status: 201, data: { y: 2 } }); // plugin đã tự parse JSON
  assert.deepEqual(JSON.parse(await obj.text()), { y: 2 });
  const bad = fromNativeResponse({ status: 401, data: '{"error":{"code":"UNAUTHENTICATED"}}' });
  assert.equal(bad.ok, false);
  assert.equal(bad.status, 401);
  const empty = fromNativeResponse({ status: 204, data: null });
  assert.equal(await empty.text(), "");
});

test("nativeFetch dùng được làm fetchImpl của ChatCore", async () => {
  const calls = [];
  const fake = { request: async (req) => { calls.push(req); return { status: 200, data: '{"ok":true}' }; } };
  const { ChatCore } = await import("../../windows/core/chat-core.js");
  const core = new ChatCore({ apiBase: "https://api.example.com", fetchImpl: nativeFetch(fake) });
  const r = await core.registerStart("CODE", "email", "a@b.c");
  assert.deepEqual(r, { ok: true });
  assert.equal(calls[0].url, "https://api.example.com/v1/registration/start");
  assert.deepEqual(calls[0].data, { inviteCode: "CODE", channel: "email", address: "a@b.c" });
});

test("injectMobile: shim chạy trước script module của trang, CSS di động sau style.css", () => {
  for (const page of ["login.html", "contacts.html", "chat.html"]) {
    const html = injectMobile(readFileSync(join(HERE, "../../windows/renderer", page), "utf8"));
    const shim = html.indexOf('<script src="frame-shim.js"></script>');
    const mod = html.indexOf('<script type="module"');
    assert.ok(shim > 0 && shim < mod, page);
    assert.ok(html.indexOf('href="mobile.css"') > html.indexOf('href="style.css"'), page);
  }
  assert.throws(() => injectMobile("<html></html>"));
});
