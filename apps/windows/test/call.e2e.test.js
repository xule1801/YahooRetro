// E2E cuộc gọi video/thoại: HAI ứng dụng Electron thật (camera/micro giả lập của Chromium), tín hiệu qua API + Supabase local,
// âm thanh/hình ảnh đi thẳng giữa hai máy bằng WebRTC (không dùng STUN bên ngoài: YC_ICE_SERVERS=none).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { _electron } from "playwright-core";
import electronPath from "electron";
import { ChatCore } from "../core/chat-core.js";
import { startApi, createInvite, emailOtp, waitFor } from "./stack.js";

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SHOTS = resolve(APP_DIR, "../../docs/screenshots");
const run = Date.now().toString(36).slice(-5);
const PW = "Mat-khau-du-dai-call";
let api, appA, appB, a, b, chatA, chatB;

async function newUser(nick) {
  const core = new ChatCore({ apiBase: api.base, insecureTls: true });
  const email = `${nick.toLowerCase()}@example.test`;
  const r = await core.registerStart(createInvite(), "email", email);
  const v = await core.registerVerify(r.registrationId, await emailOtp(email));
  await core.registerComplete(v.verificationToken, PW, nick);
  return core;
}
async function launchAndLogin(nick) {
  const app = await _electron.launch({
    executablePath: process.env.YC_UI_EXE ?? electronPath, args: process.env.YC_UI_EXE ? [] : [APP_DIR],
    env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== "ELECTRON_RUN_AS_NODE")),
      YC_API_BASE: api.base, YC_DEV_INSECURE_TLS: "1", YC_FAKE_MEDIA: "1", YC_ICE_SERVERS: "none",
      YC_USER_DATA: mkdtempSync(join(tmpdir(), "yc-call-")) },
  });
  const login = await app.firstWindow();
  await login.waitForSelector("#li-id");
  await login.fill("#li-id", nick); await login.fill("#li-pw", PW);
  await login.click("#li-submit");
  const contacts = await waitFor(() => app.windows().find((w) => /contacts\.html/.test(w.url())), 10000, "danh bạ");
  await contacts.waitForSelector(`#my-nick:text("${nick}")`);
  await contacts.locator("#statusbar", { hasText: "Đã kết nối" }).waitFor({ timeout: 15000 });
  return { app, contacts };
}
const chatOf = (app) => waitFor(() => app.windows().find((w) => /chat\.html/.test(w.url())), 15000, "cửa sổ chat");
/** Video bên kia đang chạy thật (có khung hình) */
const remotePlaying = (page) => page.locator("#remote-video").evaluate((v) => v.videoWidth > 0 && !v.paused && v.srcObject?.getVideoTracks().length > 0);

before(async () => {
  api = await startApi(18084);
  const A = await newUser(`CallAn_${run}`), B = await newUser(`CallBinh_${run}`);
  await A.sendFriendRequest(B.me.userId);
  const { incoming } = await B.listRequests();
  await B.decideRequest(incoming[0].requestId, "accept");
  a = A.me; b = B.me;
  await A.logout(); await B.logout();
  mkdirSync(SHOTS, { recursive: true });
  appA = await launchAndLogin(a.nick);
  appB = await launchAndLogin(b.nick);
});
after(async () => { await appA?.app.close().catch(() => {}); await appB?.app.close().catch(() => {}); api?.stop(); });

test("gọi video: A bấm Video Call → cửa sổ chat của B tự bật, đổ chuông → B bấm Nghe → hai bên thấy hình nhau → A kết thúc", async () => {
  await appA.contacts.locator(`.contact[data-user="${b.userId}"]`).dblclick();
  chatA = await chatOf(appA.app);
  await chatA.waitForSelector("#btn-video-call");
  // Chưa gọi: cửa sổ chat không được mở camera/micro
  assert.match(await chatA.evaluate(() => navigator.mediaDevices.getUserMedia({ audio: true }).then(() => "granted", (e) => "denied:" + e.name)), /^denied/);
  await chatA.click("#btn-video-call");
  await chatA.locator("#call-status", { hasText: "Đang gọi video" }).waitFor({ timeout: 10000 });

  chatB = await chatOf(appB.app); // B chưa mở cửa sổ chat: tự bật lên khi có cuộc gọi
  await chatB.locator("#call-incoming").waitFor({ state: "visible", timeout: 10000 });
  assert.match(await chatB.locator("#call-status").innerText(), new RegExp(`${a.nick} đang gọi video`));
  await chatB.screenshot({ path: join(SHOTS, "14-cuoc-goi-den.png") });
  await chatB.click("#btn-call-accept");

  for (const p of [chatA, chatB]) {
    try { await waitFor(() => remotePlaying(p), 20000, "video của bên kia"); }
    catch (e) { for (const q of [chatA, chatB]) console.log("chẩn đoán:", await q.evaluate(() => ({ st: document.querySelector("#call-status").innerText, hist: document.querySelector("#history").innerText.slice(-300), rv: document.querySelector("#remote-video").srcObject?.getTracks().map((t) => t.kind + ":" + t.readyState + ":" + t.muted), lv: document.querySelector("#local-video").srcObject?.getTracks().map((t) => t.kind) }))); throw e; }
    await p.locator("#call-status", { hasText: "Đang gọi video" }).waitFor({ timeout: 10000 });
    assert.equal(await p.locator("#local-video").evaluate((v) => v.srcObject?.getVideoTracks().length), 1);
  }
  await chatA.locator("#call-timer", { hasText: /00:0\d/ }).waitFor({ timeout: 5000 });
  await chatA.screenshot({ path: join(SHOTS, "15-dang-goi-video.png") });

  // Tắt/bật micro chỉ đổi trạng thái track của mình
  await chatA.click("#btn-call-mic");
  assert.equal(await chatA.locator("#btn-call-mic").getAttribute("aria-pressed"), "true");
  await chatA.click("#btn-call-mic");

  await chatA.click("#btn-call-hangup");
  await chatB.locator(".callline", { hasText: "Cuộc gọi đã kết thúc" }).waitFor({ timeout: 10000 });
  for (const p of [chatA, chatB]) assert.equal(await p.locator("#callpanel").isHidden(), true);
  // Kết thúc cuộc gọi → camera/micro được trả lại (không còn quyền media)
  const perm = await chatA.evaluate(() => navigator.mediaDevices.getUserMedia({ audio: true }).then(() => "granted", (e) => "denied:" + e.name));
  assert.match(perm, /^denied/);
});

test("gọi thoại bị từ chối: A thấy thông báo từ chối, không còn đổ chuông", async () => {
  await chatA.click("#btn-voice-call");
  await chatB.locator("#call-incoming").waitFor({ state: "visible", timeout: 10000 });
  assert.match(await chatB.locator("#call-status").innerText(), /gọi thoại/);
  await chatB.click("#btn-call-decline");
  await chatA.locator(".callline", { hasText: "đã từ chối cuộc gọi" }).waitFor({ timeout: 10000 });
  assert.equal(await chatA.locator("#callpanel").isHidden(), true);
});

test("A hủy khi B chưa nghe: B thấy cuộc gọi nhỡ", async () => {
  await chatA.click("#btn-video-call");
  await chatB.locator("#call-incoming").waitFor({ state: "visible", timeout: 10000 });
  await chatA.click("#btn-call-hangup");
  await chatB.locator(".callline", { hasText: "Cuộc gọi nhỡ" }).waitFor({ timeout: 10000 });
  assert.equal(await chatB.locator("#callpanel").isHidden(), true);
});
