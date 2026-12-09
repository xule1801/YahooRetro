// E2E bản di động: chạy đúng thư mục www/ của app (vỏ shell.js + giao diện renderer trong iframe) trong Chromium/Edge
// giả lập điện thoại (412×915, cảm ứng), nối API thật + Supabase LOCAL (không đụng dữ liệu thật).
// Trình duyệt thay cho WebView Android (cùng nhân Chromium); phần gọi HTTP gốc (CapacitorHttp) đã có test riêng.
// Chạy: npm run test:e2e -w apps/mobile   (cần `npm run supabase:start` và .env.test như test E2E bản Windows)
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve, extname, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright-core";
import { ChatCore } from "../../windows/core/chat-core.js";
import { startApi, createInvite, emailOtp, waitFor, sleep } from "../../windows/test/stack.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const SHOTS = resolve(HERE, "../../../docs/screenshots");
const WWW = join(mkdtempSync(join(tmpdir(), "yc-mobile-")), "www");
const run = Date.now().toString(36).slice(-5);
const PW = "Mat-khau-du-dai-mb";
let api, server, base, browser, page, B, aMe;

async function newUser(core, nick) {
  const email = `${nick.toLowerCase()}@example.test`;
  const r = await core.registerStart(createInvite(), "email", email);
  const v = await core.registerVerify(r.registrationId, await emailOtp(email));
  await core.registerComplete(v.verificationToken, PW, nick);
  return core.me;
}

/** Máy chủ tĩnh cho www/ + chuyển tiếp /v1 tới API (cùng nguồn → không cần CORS, như HTTP gốc trên điện thoại). */
function serve(apiBase) {
  const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json" };
  return new Promise((ok) => {
    const s = createServer(async (req, res) => {
      const url = new URL(req.url, "http://x");
      if (url.pathname.startsWith("/v1/") || url.pathname === "/healthz") {
        const chunks = []; for await (const c of req) chunks.push(c);
        const headers = { ...req.headers }; delete headers.host; delete headers.origin;
        const r = await fetch(apiBase + req.url, { method: req.method, headers, body: chunks.length ? Buffer.concat(chunks) : undefined });
        res.writeHead(r.status, { "content-type": r.headers.get("content-type") ?? "application/json" });
        res.end(Buffer.from(await r.arrayBuffer()));
        return;
      }
      const file = normalize(join(WWW, url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname)));
      if (!file.startsWith(WWW)) { res.writeHead(403).end(); return; }
      let body;
      try { body = await readFile(file); } catch { res.writeHead(404).end(); return; }
      res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" }).end(body);
    });
    s.listen(0, "127.0.0.1", () => ok(s));
  });
}

const visible = () => page.frameLocator("iframe.screen:not([hidden])");
const activeSrc = () => page.locator("iframe.screen:not([hidden])").getAttribute("src");

before(async () => {
  api = await startApi(18090);
  server = await serve(api.base);
  base = `http://127.0.0.1:${server.address().port}`;
  execFileSync(process.execPath, [resolve(HERE, "../scripts/build-web.mjs")], { env: { ...process.env, YC_WWW_OUT: WWW, YC_MOBILE_TEST_API_BASE: base }, stdio: "inherit" });
  const A = new ChatCore({ apiBase: api.base, insecureTls: true });
  B = new ChatCore({ apiBase: api.base, insecureTls: true });
  aMe = await newUser(A, `MbAn_${run}`);
  await newUser(B, `MbBinh_${run}`);
  await A.sendFriendRequest(B.me.userId);
  const { incoming } = await B.listRequests();
  await B.decideRequest(incoming[0].requestId, "accept");
  await A.logout();
  await B.connect();
  browser = await chromium.launch({ channel: process.env.YC_BROWSER ?? "msedge" });
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: "vi-VN" });
  page = await ctx.newPage();
  page.on("pageerror", (e) => console.error("[pageerror]", e.message));
});
after(async () => { await browser?.close().catch(() => {}); await B?.disconnect(); server?.close(); api?.stop(); });

test("đăng nhập trên điện thoại → danh bạ có bạn bè, thấy trạng thái Online", async () => {
  await page.goto(base + "/");
  await page.waitForSelector("#splash", { state: "detached" });
  assert.match(await activeSrc(), /login\.html/);
  const login = visible();
  await login.locator("#li-id").fill(aMe.nick);
  await login.locator("#li-pw").fill(PW);
  await page.screenshot({ path: join(SHOTS, "mobile-login.png") });
  await login.locator("#li-submit").tap();
  await waitFor(async () => /contacts\.html/.test(await activeSrc()), 10000, "màn hình danh bạ");
  const contacts = visible();
  await contacts.locator(`.contact[data-user="${B.me.userId}"]`).waitFor();
  await waitFor(async () => /\bonline\b/.test(await contacts.locator(`.contact[data-user="${B.me.userId}"]`).getAttribute("class")), 15000, "B Online");
  assert.equal(await page.locator("iframe.screen").count(), 1, "màn hình đăng nhập đã được bỏ");
  assert.equal(await page.locator("#topbar").isVisible(), false);
  // B thấy A Online
  await waitFor(() => B.contactsView().groups.flatMap((g) => g.contacts).find((c) => c.userId === aMe.userId)?.mode === "online", 15000, "A Online với B");
  await sleep(500);
  await page.screenshot({ path: join(SHOTS, "mobile-contacts.png") });
});

test("tin nhắn đến khi đang ở danh bạ → dải thông báo + nick in đậm; chạm dòng bạn bè → mở chat, đã xem", async () => {
  const contacts = visible();
  const row = contacts.locator(`.contact[data-user="${B.me.userId}"]`);
  await B.sendMessage(aMe.userId, "Chào An từ điện thoại!");
  await page.locator("#banner").waitFor({ state: "visible", timeout: 10000 });
  assert.match(await page.locator("#banner").innerText(), /MbBinh_.*Chào An từ điện thoại!/);
  await waitFor(async () => /unread/.test(await row.getAttribute("class")), 10000, "nick in đậm");
  await page.screenshot({ path: join(SHOTS, "mobile-banner.png") });
  // Chưa mở xem → bên gửi chưa thấy "đã xem"
  const sent = () => B.conversation(aMe.userId).find((m) => m.body === "Chào An từ điện thoại!");
  await sleep(800);
  assert.notEqual(sent()?.status, "read");
  await row.locator(".who").tap();
  await waitFor(async () => /chat\.html/.test(await activeSrc()), 5000, "màn hình chat");
  assert.equal(await page.locator("#topbar").isVisible(), true);
  assert.match(await page.locator("#topbar-title").innerText(), /MbBinh_/);
  const chat = visible();
  await chat.locator(".msg.in", { hasText: "Chào An từ điện thoại!" }).waitFor();
  await waitFor(() => sent()?.status === "read", 10000, "B thấy đã xem");
});

test("gửi tin + smiley từ điện thoại; bạn trả lời hiện ngay; Buzz làm rung màn hình", async () => {
  const chat = visible();
  await chat.locator("#input").fill("Gửi từ mobile :) ");
  await chat.locator("#compose button[type=submit]").tap();
  await waitFor(() => B.conversation(aMe.userId).some((m) => m.dir === "in" && m.body.startsWith("Gửi từ mobile")), 10000, "B nhận tin");
  await chat.locator(".msg.out .state.stored, .msg.out .state.delivered, .msg.out .state.read").first().waitFor({ timeout: 10000 });
  await B.sendMessage(aMe.userId, "Nhận được rồi nhé");
  await chat.locator(".msg.in", { hasText: "Nhận được rồi nhé" }).waitFor({ timeout: 10000 });
  await sleep(500);
  assert.doesNotMatch(await page.locator("#banner").innerText(), /Nhận được rồi nhé/, "đang xem chat thì không hiện dải thông báo");
  // Buzz từ B → màn hình rung (class shake trên #stage) + dòng BUZZ!!!
  await sleep(1200);
  const r = await B.buzz(aMe.userId);
  assert.ok(r.ok, JSON.stringify(r));
  await waitFor(async () => (await page.locator("#stage").getAttribute("class"))?.includes("shake"), 5000, "rung màn hình");
  await chat.locator(".buzzline", { hasText: "BUZZ!!!" }).waitFor({ timeout: 5000 });
  await sleep(600);
  await page.screenshot({ path: join(SHOTS, "mobile-chat.png") });
});

test("nút ‹ Danh bạ quay lại danh bạ (chat vẫn chạy ngầm); ✕ đóng chat; Đăng xuất về màn hình đăng nhập", async () => {
  await page.locator("#topbar-back").tap();
  await waitFor(async () => /contacts\.html/.test(await activeSrc()), 5000, "về danh bạ");
  assert.equal(await page.locator("iframe.screen").count(), 2, "màn hình chat vẫn còn (chạy ngầm)");
  await B.sendMessage(aMe.userId, "Tin lúc đang ở danh bạ");
  await page.locator("#banner", { hasText: "Tin lúc đang ở danh bạ" }).waitFor({ timeout: 10000 });
  await page.locator("#banner").tap(); // chạm dải thông báo → mở đúng cuộc chat
  await waitFor(async () => /chat\.html/.test(await activeSrc()), 5000, "mở chat từ dải thông báo");
  await page.locator("#topbar-close").tap();
  await waitFor(async () => (await page.locator("iframe.screen").count()) === 1 && /contacts\.html/.test(await activeSrc()), 5000, "đóng chat");
  const contacts = visible();
  await contacts.locator("#btn-menu").tap();
  await contacts.locator("#panel button", { hasText: "Đăng xuất" }).tap();
  await waitFor(async () => /login\.html/.test(await activeSrc()), 10000, "về đăng nhập");
  await waitFor(async () => (await visible().locator("#li-id").inputValue().catch(() => "")) === aMe.nick, 5000, "ghi nhớ nick");
  await waitFor(() => B.contactsView().groups.flatMap((g) => g.contacts).find((c) => c.userId === aMe.userId)?.mode === "offline", 15000, "A Offline với B");
});
