// E2E giao diện cho yêu cầu 2026-12-09 (đợt 2): màn hình đăng nhập kiểu cổ điển (đăng nhập ẩn), dòng trạng thái
// nghiêng cạnh nick, nick in đậm khi có tin chưa đọc, trạng thái "đã gửi"/"đã xem" (bạn Ẩn thì không "đã xem"),
// nút gọi video/thoại bị khóa khi bạn Offline/Ẩn.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { _electron } from "playwright-core";
import electronPath from "electron";
import { ChatCore } from "../core/chat-core.js";
import { startApi, createInvite, emailOtp, waitFor, sleep } from "./stack.js";

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SHOTS = resolve(APP_DIR, "../../docs/screenshots");
const run = Date.now().toString(36).slice(-5);
const PW = "Mat-khau-du-dai-sr";
const USER_DATA = join(mkdtempSync(join(tmpdir(), "yc-sr-")), "userdata");
let api, app, B, aMe, contacts, chat;

async function newUser(core, nick) {
  const email = `${nick.toLowerCase()}@example.test`;
  const r = await core.registerStart(createInvite(), "email", email);
  const v = await core.registerVerify(r.registrationId, await emailOtp(email));
  await core.registerComplete(v.verificationToken, PW, nick);
  return core.me;
}
const pageFor = (re) => waitFor(() => app.windows().find((w) => re.test(w.url())), 10000, "cửa sổ " + re);
const row = () => contacts.locator(`.contact[data-user="${B.me.userId}"]`);
const bSees = () => B.contactsView().groups.flatMap((g) => g.contacts).find((c) => c.userId === aMe.userId)?.mode;

before(async () => {
  api = await startApi(18085);
  const A = new ChatCore({ apiBase: api.base, insecureTls: true });
  B = new ChatCore({ apiBase: api.base, insecureTls: true });
  aMe = await newUser(A, `SrAn_${run}`);
  await newUser(B, `SrBinh_${run}`);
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

test("màn hình đăng nhập kiểu cổ điển (tiếng Việt): menu, 3 tùy chọn; đăng nhập ẩn → bạn bè thấy Offline", async () => {
  const login = await app.firstWindow();
  await login.waitForSelector("#li-id");
  assert.deepEqual(await login.locator(".menubar .menu-btn").allInnerTexts(), ["Messenger", "Trợ giúp"]);
  assert.match(await login.locator("label[for=li-id]").innerText(), /Nick Zahu!:/);
  assert.match(await login.locator("#pane-login").innerText(), /Ghi nhớ nick của tôi[\s\S]*Tự động đăng nhập[\s\S]*Đăng nhập ở chế độ ẩn với mọi người/);
  // menu Messenger → Đăng ký nick mới… chuyển sang màn hình đăng ký; quay lại được
  await login.click("#menu-messenger");
  await login.click("#menu-messenger-list [data-go=register]");
  await login.locator("#pane-register").waitFor({ state: "visible" });
  await login.locator("#pane-register .go-login").click();
  await login.locator("#pane-login").waitFor({ state: "visible" });
  await login.screenshot({ path: join(SHOTS, "20-dang-nhap-co-dien.png") });

  await login.fill("#li-id", aMe.nick);
  await login.fill("#li-pw", PW);
  await login.check("#li-invisible");
  await login.click("#li-submit");
  contacts = await pageFor(/contacts\.html/);
  await contacts.waitForSelector(`#my-nick:text("${aMe.nick}")`);
  assert.equal(await contacts.inputValue("#my-mode"), "invisible");
  await row().waitFor();
  await sleep(2500);
  assert.equal(bSees(), "offline", "đăng nhập ẩn: bạn bè không thấy online");
  await contacts.selectOption("#my-mode", "online");
  await waitFor(() => bSees() === "online", 8000, "B thấy A online");
});

test("dòng trạng thái hiện nghiêng ngay cạnh nick; nick bình thường không in đậm", async () => {
  await B.setPresence("online", "Better in time");
  await row().locator(".st", { hasText: "Better in time" }).waitFor({ timeout: 8000 });
  assert.equal(await row().locator(".who").innerText(), `${B.me.nick} - Better in time`);
  assert.equal(await row().locator(".st").evaluate((n) => getComputedStyle(n).fontStyle), "italic");
  assert.equal(await row().locator(".nick").evaluate((n) => getComputedStyle(n).fontWeight), "400");
  await B.setPresence("away", "");
  await row().locator(".st", { hasText: "Vắng mặt" }).waitFor({ timeout: 8000 });
  await B.setPresence("online", "Better in time");
  await row().locator(".dot.online").waitFor({ timeout: 8000 });
});

test("tin chưa đọc: nick in đậm; mở cửa sổ chat xem → hết đậm, bạn thấy 'đã xem'", async () => {
  await contacts.evaluate(() => window.yc.app("settings", { autoOpenChat: false })); // không tự bật cửa sổ → tin nằm chờ
  const sent = await B.sendMessage(aMe.userId, "Có đó không?");
  await contacts.locator(`.contact.unread[data-user="${B.me.userId}"]`).waitFor({ timeout: 8000 });
  assert.equal(await row().locator(".nick").evaluate((n) => getComputedStyle(n).fontWeight), "700");
  await contacts.screenshot({ path: join(SHOTS, "21-danh-ba-chua-doc.png") });
  await row().dblclick();
  chat = await pageFor(/chat\.html/);
  await chat.locator(".msg.in", { hasText: "Có đó không?" }).waitFor();
  await waitFor(async () => !(await row().evaluate((n) => n.classList.contains("unread"))), 8000, "hết in đậm");
  await waitFor(() => B.conversation(aMe.userId).find((m) => m.originId === sent.originId)?.status === "read", 8000, "B thấy đã xem");
});

test("trạng thái tin gửi: 'đã gửi' → 'đã xem'; bạn đang Ẩn mở tin thì KHÔNG hiện 'đã xem'", async () => {
  await chat.fill("#input", "Tin 1");
  await chat.keyboard.press("Enter");
  const st1 = chat.locator(".msg.out", { hasText: "Tin 1" }).locator(".state");
  await st1.filter({ hasText: "đã gửi" }).waitFor({ timeout: 8000 });
  await waitFor(() => B.unreadCount(aMe.userId) > 0, 8000, "B nhận Tin 1");
  B.markRead(aMe.userId);
  await st1.filter({ hasText: "đã xem" }).waitFor({ timeout: 8000 });

  await B.setPresence("invisible");
  await chat.fill("#input", "Tin 2");
  await chat.keyboard.press("Enter");
  const st2 = chat.locator(".msg.out", { hasText: "Tin 2" }).locator(".state");
  await st2.filter({ hasText: "đã gửi" }).waitFor({ timeout: 8000 });
  await waitFor(() => B.unreadCount(aMe.userId) > 0, 8000, "B nhận Tin 2");
  assert.equal(B.markRead(aMe.userId), 1);
  await sleep(2000);
  assert.equal(await st2.innerText(), "đã gửi");
  // đóng/mở lại cửa sổ (tải lại từ bộ nhớ) vẫn không lộ
  await B.setPresence("online", "");
  await sleep(1000);
  assert.equal(await st2.innerText(), "đã gửi");
  await chat.screenshot({ path: join(SHOTS, "22-da-gui-da-xem.png") });
});

test("nút Video Call / Voice Call: bạn online → bấm được; bạn Ẩn hoặc Offline → mờ, không bấm được", async () => {
  const video = chat.locator("#btn-video-call"), voice = chat.locator("#btn-voice-call");
  await waitFor(async () => (await video.isEnabled()) && (await voice.isEnabled()), 40000, "nút gọi bật");
  await B.setPresence("invisible");
  await waitFor(async () => (await video.isDisabled()) && (await voice.isDisabled()), 40000, "nút gọi khóa khi Ẩn");
  assert.ok(Number(await video.evaluate((n) => getComputedStyle(n).opacity)) < 0.6, "nút bị làm mờ");
  assert.match(await video.getAttribute("title"), /chỉ gọi được khi .* đang online/);
  await video.click({ force: true });
  await sleep(500);
  assert.equal(await chat.locator("#callpanel").isHidden(), true, "không bắt đầu cuộc gọi");
  await chat.screenshot({ path: join(SHOTS, "23-nut-goi-mo.png") });
  await B.setPresence("online", "");
  // B vừa đổi trạng thái nhiều lần: lõi tự giãn nhịp (giới hạn 5 lần/30 giây của Supabase Realtime) → có thể chờ tới ~30 giây.
  await waitFor(async () => video.isEnabled(), 40000, "bật lại khi online");
  await B.disconnect();
  await waitFor(async () => (await video.isDisabled()) && (await voice.isDisabled()), 15000, "nút gọi khóa khi Offline");
});
