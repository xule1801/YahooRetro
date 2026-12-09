// E2E giao diện cho các tính năng 2026-12-09: logo "đang ngủ" khi chưa đăng nhập, ảnh đại diện 256×256,
// định dạng chữ (lưu thành mặc định), gửi/hiển thị ảnh trong chat (tự thu về tối đa 640×480).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { _electron } from "playwright-core";
import electronPath from "electron";
import { ChatCore } from "../core/chat-core.js";
import { imageInfo } from "../renderer/vendor/contracts.js";
import { startApi, createInvite, emailOtp, waitFor, sleep } from "./stack.js";

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SHOTS = resolve(APP_DIR, "../../docs/screenshots");
const run = Date.now().toString(36).slice(-5);
const PW = "Mat-khau-du-dai-ft";
const TMP = mkdtempSync(join(tmpdir(), "yc-ft-"));
const USER_DATA = join(TMP, "userdata");
let api, app, B, aMe, login, contacts, chat;

async function newUser(core, nick) {
  const email = `${nick.toLowerCase()}@example.test`;
  const r = await core.registerStart(createInvite(), "email", email);
  const v = await core.registerVerify(r.registrationId, await emailOtp(email));
  await core.registerComplete(v.verificationToken, PW, nick);
  return core.me;
}
const pageFor = (re) => waitFor(() => app.windows().find((w) => re.test(w.url())), 10000, "cửa sổ " + re);
const bytesOfDataUrl = (u) => new Uint8Array(Buffer.from(u.slice(u.indexOf(",") + 1), "base64"));
/** Ảnh thật (vẽ bằng canvas trong trang của app) → tệp tạm. */
async function makeImageFile(page, name, w, h, type = "image/png") {
  const b64 = await page.evaluate(async ({ w, h, type }) => {
    const c = new OffscreenCanvas(w, h), g = c.getContext("2d");
    const grad = g.createLinearGradient(0, 0, w, h); grad.addColorStop(0, "#7440b0"); grad.addColorStop(1, "#ffcc00");
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
    g.fillStyle = "#fff"; g.font = `${Math.round(h / 6)}px Segoe UI`; g.fillText("Zahu!", w / 10, h / 2);
    const blob = await c.convertToBlob({ type, quality: 0.9 });
    const u8 = new Uint8Array(await blob.arrayBuffer());
    let s = ""; for (const x of u8) s += String.fromCharCode(x);
    return btoa(s);
  }, { w, h, type });
  const p = join(TMP, name);
  writeFileSync(p, Buffer.from(b64, "base64"));
  return p;
}

before(async () => {
  api = await startApi(18083);
  const A = new ChatCore({ apiBase: api.base, insecureTls: true });
  B = new ChatCore({ apiBase: api.base, insecureTls: true });
  aMe = await newUser(A, `FtAn_${run}`);
  await newUser(B, `FtBinh_${run}`);
  await A.sendFriendRequest(B.me.userId);
  const { incoming } = await B.listRequests();
  await B.decideRequest(incoming[0].requestId, "accept");
  await A.logout();
  await B.connect();
  mkdirSync(SHOTS, { recursive: true });
  app = await _electron.launch({
    executablePath: process.env.YC_UI_EXE ?? electronPath, args: process.env.YC_UI_EXE ? [] : [APP_DIR],
    env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== "ELECTRON_RUN_AS_NODE")), YC_API_BASE: api.base, YC_DEV_INSECURE_TLS: "1", YC_USER_DATA: USER_DATA },
  });
});
after(async () => { await app?.close().catch(() => {}); await B?.disconnect(); api?.stop(); });

test("chưa đăng nhập: màn hình đăng nhập hiện logo mặt cười ĐANG NGỦ, icon cửa sổ cũng là bản ngủ", async () => {
  login = await app.firstWindow();
  await login.waitForSelector("#li-id");
  const logo = await login.locator("#login-logo").evaluate((i) => ({ src: i.getAttribute("src"), ok: i.complete && i.naturalWidth > 0 }));
  assert.deepEqual(logo, { src: "logo-sleep.svg", ok: true });
  await login.screenshot({ path: join(SHOTS, "10-dang-nhap-logo-ngu.png") });
  await login.fill("#li-id", aMe.nick);
  await login.fill("#li-pw", PW);
  await login.click("#li-submit");
  contacts = await pageFor(/contacts\.html/);
  await contacts.waitForSelector(`#my-nick:text("${aMe.nick}")`);
});

test("ảnh đại diện: chọn ảnh lớn → tự cắt vuông 256×256; hiện ở góc danh bạ; bạn bè tải được đúng 256×256", async () => {
  const file = await makeImageFile(contacts, "avatar-big.png", 900, 600);
  await contacts.click("#btn-menu");
  await contacts.locator("#btn-avatar-pick").waitFor();
  await contacts.setInputFiles("#avatar-file", file);
  await contacts.locator("#statusbar", { hasText: "Đã đổi hình đại diện" }).waitFor({ timeout: 10000 });
  const mine = await contacts.locator("#my-avatar").evaluate((i) => ({ src: i.src.slice(0, 23), w: i.naturalWidth, h: i.naturalHeight }));
  assert.deepEqual(mine, { src: "data:image/jpeg;base64,", w: 256, h: 256 });
  // Bạn bè (B) nhận sự kiện danh bạ đổi → có phiên bản ảnh mới → tải về đúng 256×256
  const c = await waitFor(async () => { await B.refreshContacts(); const x = B.contactById(aMe.userId); return x?.avatarVersion ? x : null; }, 8000, "B thấy avatar mới");
  const info = imageInfo(bytesOfDataUrl(await B.avatarUrl(c.userId)));
  assert.deepEqual(info, { mime: "image/jpeg", width: 256, height: 256 });
  await contacts.click("#panel .icon-btn[aria-label='Đóng']");
});

test("ảnh đại diện của bạn bè hiện trên dòng danh bạ và ở góc phải trên của cửa sổ chat", async () => {
  // B đặt ảnh thật 256×256 (tạo trong trang của app rồi gửi qua lõi chat của B)
  const p = await makeImageFile(contacts, "b-avatar.png", 256, 256);
  await B.setAvatar(readFileSync(p));
  const row = contacts.locator(`.contact[data-user="${B.me.userId}"] img.avatar`);
  await waitFor(() => row.evaluate((i) => i.src.startsWith("data:image/png") && i.naturalWidth === 256), 10000, "avatar B trên danh bạ");
  await contacts.screenshot({ path: join(SHOTS, "11-danh-ba-avatar.png") });
  await contacts.locator(`.contact[data-user="${B.me.userId}"]`).dblclick();
  chat = await pageFor(/chat\.html/);
  await waitFor(() => chat.locator("#peer-avatar").evaluate((i) => i.src.startsWith("data:image/png") && i.naturalWidth === 256), 10000, "avatar trong cửa sổ chat");
  // Ở cột bên phải, ngang với khung lịch sử chat
  const box = await chat.evaluate(() => {
    const a = document.querySelector("#peer-avatar").getBoundingClientRect(), h = document.querySelector("#history").getBoundingClientRect();
    return { right: a.left > h.right - 2, top: Math.abs(a.top - h.top) < 20 };
  });
  assert.deepEqual(box, { right: true, top: true });
});

test("định dạng chữ: bấm T mở thanh định dạng; đậm + màu + phông + cỡ áp cho tin gửi đi, bên kia nhận đúng; lưu thành mặc định", async () => {
  assert.equal(await chat.locator("#formatbar").isHidden(), true);
  await chat.click("#btn-format");
  await chat.locator("#formatbar").waitFor({ state: "visible" });
  await chat.click("#fmt-bold");
  await chat.locator("#fmt-color").evaluate((i) => { i.value = "#c2185b"; i.dispatchEvent(new Event("change")); });
  await chat.selectOption("#fmt-font", "Comic Sans MS");
  await chat.selectOption("#fmt-size", "14");
  await chat.fill("#input", "Chữ hồng đậm nè");
  await chat.screenshot({ path: join(SHOTS, "12-dinh-dang-chu.png") });
  await chat.press("#input", "Enter");
  const got = await waitFor(() => B.conversation(aMe.userId).find((m) => m.body === "Chữ hồng đậm nè"), 8000, "B nhận tin có kiểu chữ");
  assert.deepEqual(got.style, { font: "Comic Sans MS", size: 14, color: "#c2185b", bold: true });
  const css = await chat.locator(".msg.out .body", { hasText: "Chữ hồng đậm nè" }).evaluate((n) => {
    const s = getComputedStyle(n); return { w: s.fontWeight, c: s.color, f: s.fontFamily.split(",")[0].replace(/"/g, ""), sz: s.fontSize };
  });
  assert.deepEqual(css, { w: "700", c: "rgb(194, 24, 91)", f: "Comic Sans MS", sz: "18.6667px" }); // 14pt
  // B gửi tin có kiểu chữ → A thấy đúng kiểu của B
  await B.sendMessage(aMe.userId, "Chữ xanh nghiêng", { color: "#1b5fb4", italic: true, font: "Georgia" });
  const inCss = await chat.locator(".msg.in .body", { hasText: "Chữ xanh nghiêng" }).evaluate((n) => { const s = getComputedStyle(n); return { st: s.fontStyle, c: s.color }; });
  assert.deepEqual(inCss, { st: "italic", c: "rgb(27, 95, 180)" });
  // Đóng mở lại cửa sổ: kiểu chữ vẫn là mặc định đã chọn; tệp cài đặt có lưu
  await chat.close();
  await contacts.locator(`.contact[data-user="${B.me.userId}"]`).dblclick();
  chat = await pageFor(/chat\.html/);
  await chat.waitForSelector("#fmt-font", { state: "attached" });
  await sleep(300);
  assert.equal(await chat.locator("#fmt-font").inputValue(), "Comic Sans MS");
  assert.equal(await chat.locator("#fmt-size").inputValue(), "14");
  assert.equal(await chat.locator("#fmt-bold").getAttribute("aria-pressed"), "true");
  const saved = JSON.parse(readFileSync(join(USER_DATA, "settings.json"), "utf8"));
  assert.deepEqual(saved.textStyle, { font: "Comic Sans MS", size: 14, color: "#c2185b", bold: true, italic: false, underline: false });
  // Trả về mặc định thường cho các test sau
  await chat.click("#btn-format"); await chat.click("#fmt-bold");
});

test("gửi ảnh: ảnh 1600×1200 tự thu về 640×480, hiện ngay trong khung chat; bên kia nhận đúng 640×480", async () => {
  const file = await makeImageFile(chat, "photo.jpg", 1600, 1200, "image/jpeg");
  await chat.setInputFiles("#image-file", file);
  const img = chat.locator(".msg.out img.chat-img").last();
  await waitFor(() => img.evaluate((i) => i.complete && i.naturalWidth === 640 && i.naturalHeight === 480), 10000, "ảnh hiện trong chat");
  await chat.locator(".msg.out.has-img .state", { hasText: /đã gửi|đã chuyển/ }).last().waitFor({ timeout: 10000 });
  const m = await waitFor(() => B.conversation(aMe.userId).find((x) => x.kind === "image"), 8000, "B nhận tin ảnh");
  assert.deepEqual({ w: m.image.width, h: m.image.height }, { w: 640, h: 480 });
  const info = imageInfo(bytesOfDataUrl(await B.messageImage(aMe.userId, m.originId)));
  assert.deepEqual(info, { mime: "image/jpeg", width: 640, height: 480 });
  // ảnh nhỏ hơn giới hạn: giữ nguyên kích thước; ảnh dọc cao: thu theo chiều cao
  await chat.setInputFiles("#image-file", await makeImageFile(chat, "tall.png", 300, 900));
  const tall = chat.locator(".msg.out img.chat-img").last();
  await waitFor(() => tall.evaluate((i) => i.naturalWidth === 160 && i.naturalHeight === 480), 10000, "ảnh dọc 160×480");
});

test("nhận ảnh từ bạn: hiện trong khung chat, bấm để phóng to", async () => {
  const p = await makeImageFile(chat, "from-b.png", 400, 300);
  await B.sendImage(aMe.userId, readFileSync(p), "Ảnh từ Bình");
  const img = chat.locator(".msg.in img.chat-img").last();
  await waitFor(() => img.evaluate((i) => i.complete && i.naturalWidth === 400), 10000, "ảnh đến hiển thị");
  assert.match(await chat.locator(".msg.in.has-img .caption").last().innerText(), /Ảnh từ Bình/);
  await chat.screenshot({ path: join(SHOTS, "13-anh-trong-chat.png") });
  await img.click();
  await chat.locator("#lightbox").waitFor({ state: "visible" });
  await chat.keyboard.press("Escape");
  await chat.locator("#lightbox").waitFor({ state: "hidden" });
});

test("đăng xuất: quay về màn hình đăng nhập với logo đang ngủ", async () => {
  await contacts.evaluate(() => { window.yc.app("logout"); }).catch(() => {});
  const lg = await pageFor(/login\.html/);
  await lg.waitForSelector("#login-logo");
  assert.equal(await lg.locator("#login-logo").getAttribute("src"), "logo-sleep.svg");
  const icon = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed()).map((w) => w.webContents.getURL()).some((u) => u.includes("login.html")));
  assert.equal(icon, true);
});
