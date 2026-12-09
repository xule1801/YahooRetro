// Vỏ ứng dụng di động (iPhone/Android) — tương đương main process của bản Windows (apps/windows/main/main.js).
// Một WebView duy nhất: ChatCore chạy ngay trong trang này; mỗi "cửa sổ" của bản Windows (đăng nhập, danh bạ, từng cuộc chat)
// là một <iframe> cùng nguồn nạp NGUYÊN giao diện renderer của bản Windows. frame-shim.js trong mỗi iframe tạo window.yc
// nối về đây (thay preload + IPC), nên hai bản dùng chung một bộ giao diện và một lõi chat.
import { Capacitor, CapacitorHttp } from "@capacitor/core";
import { App } from "@capacitor/app";
import { Preferences } from "@capacitor/preferences";
import { Haptics } from "@capacitor/haptics";
import { LocalNotifications } from "@capacitor/local-notifications";
import { ChatCore } from "../../windows/core/chat-core.js";
import { decideBuzzEffect, decideIncomingMessage, mergeSettings, normalizeTextStyle } from "../../windows/core/model.js";
import APP_CONFIG from "../../windows/app-config.json";
import { nativeFetch } from "./native-fetch.js";

const NATIVE = Capacitor.isNativePlatform();
const PLATFORM = Capacitor.getPlatform(); // "android" | "ios" | "web"
document.documentElement.classList.add(`platform-${PLATFORM}`);

// ---------------------------------------------------------------- Cài đặt & phiên
// Máy chủ cài sẵn lúc build (dùng chung apps/windows/app-config.json với bản Windows).
// (__YC_API_BASE_OVERRIDE__ do build-web.mjs thay khi dựng bản cho test E2E; bản phát hành luôn là null.)
const API_BASE = __YC_API_BASE_OVERRIDE__ ?? APP_CONFIG.apiBase;
const BUILD_DEFAULTS = API_BASE ? { apiBase: API_BASE } : {};
const ICE_SERVERS = Array.isArray(APP_CONFIG.iceServers) ? APP_CONFIG.iceServers : [{ urls: "stun:stun.l.google.com:19302" }];
const K_SETTINGS = "settings", K_SESSION = "session";
let settings = mergeSettings({}, {}, BUILD_DEFAULTS);
async function loadSettings() {
  let saved = {};
  try { saved = JSON.parse((await Preferences.get({ key: K_SETTINGS })).value ?? "{}"); } catch { /* lần đầu */ }
  settings = mergeSettings(saved, {}, BUILD_DEFAULTS);
}
const saveSettings = () => Preferences.set({ key: K_SETTINGS, value: JSON.stringify(mergeSettings.persistable(settings)) });
// Token phiên nằm trong vùng dữ liệu riêng của app (Android: SharedPreferences; iOS: UserDefaults) — không lưu mật khẩu.
async function saveSession(token) { if (settings.rememberMe) await Preferences.set({ key: K_SESSION, value: token }); }
async function loadSession() { return (await Preferences.get({ key: K_SESSION })).value || null; }
const clearSession = () => Preferences.remove({ key: K_SESSION }).catch(() => {});

// ---------------------------------------------------------------- Lõi chat
// API trên Vercel không mở CORS cho trình duyệt → gọi qua HTTP gốc của hệ điều hành (CapacitorHttp).
// Supabase (Realtime/RPC) đi thẳng từ WebView như bình thường.
const API_FETCH = NATIVE ? nativeFetch(CapacitorHttp) : globalThis.fetch.bind(globalThis);
let core = null;
function createCore() {
  core?.removeAllListeners();
  core = new ChatCore({ apiBase: settings.apiBase, fetchImpl: API_FETCH });
  for (const ev of ["contacts", "presence", "message", "message-status", "connection", "server-event", "requests-changed", "me", "me-presence", "history-synced", "messages-expired"]) {
    core.on(ev, (payload) => broadcast(ev, payload));
  }
  core.on("buzz", onBuzz);
  core.on("incoming-message", onIncomingMessage);
  core.on("message", onMessageForNotice);
  core.on("call-signal", onCallSignal);
  core.on("session-expired", () => logout("Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại."));
  core.on("warn", (w) => console.warn("[core]", w));
  return core;
}

// ---------------------------------------------------------------- Màn hình (iframe)
const stage = document.getElementById("stage");
const topbar = document.getElementById("topbar");
let loginFrame = null, contactsFrame = null;
const chatFrames = new Map(); // userId → iframe
let active = null; // iframe đang hiển thị
let foreground = true; // app đang ở tiền cảnh
const listeners = new Map(); // iframe → Set<fn> (yc.on của từng màn hình)

function makeFrame(page, query = {}) {
  const f = document.createElement("iframe");
  const qs = new URLSearchParams(query).toString();
  f.src = `${page}${qs ? "?" + qs : ""}`;
  f.className = "screen";
  f.setAttribute("allow", "camera; microphone; autoplay");
  f.setAttribute("title", "Zahu!Messenger");
  f.hidden = true;
  stage.append(f);
  return f;
}
function destroyFrame(f) {
  if (!f) return;
  listeners.delete(f);
  if (active === f) active = null;
  f.remove();
}
/** Hiển thị một màn hình; các màn hình khác vẫn chạy ngầm (nhận tin, đổ chuông) như cửa sổ bị che. */
function show(f) {
  const prev = active;
  active = f;
  for (const x of stage.querySelectorAll("iframe.screen")) x.hidden = x !== f;
  renderTopbar();
  if (bannerPeer && bannerPeer === chatPeerOf(f)) banner.hidden = true; // đã mở đúng cuộc chat đó
  if (prev && prev !== f) signalVisibility(prev);
  signalVisibility(f);
  try { f.contentWindow?.focus(); } catch { /* */ }
}
/** Báo cho trang trong iframe biết nó vừa được/thôi được xem (frame-shim đổi document.visibilityState/hasFocus). */
function signalVisibility(f) {
  const w = f?.contentWindow;
  if (!w) return;
  try {
    w.dispatchEvent(new w.Event("visibilitychange"));
    if (isViewing(f)) w.dispatchEvent(new w.Event("focus"));
  } catch { /* trang chưa tải xong */ }
}
const isViewing = (f) => !!f && f === active && foreground;
function chatPeerOf(f) { for (const [peer, x] of chatFrames) if (x === f) return peer; return null; }

function renderTopbar() {
  const peer = chatPeerOf(active);
  topbar.hidden = !peer;
  if (!peer) return;
  const c = core?.contactById(peer);
  document.getElementById("topbar-title").textContent = c ? c.nick : "Chat";
  const others = [...chatFrames.keys()].filter((p) => p !== peer && core?.unreadCount(p) > 0).length;
  const badge = document.getElementById("topbar-badge");
  badge.hidden = others === 0;
  badge.textContent = String(others);
}
document.getElementById("topbar-back").addEventListener("click", () => goBack());
document.getElementById("topbar-close").addEventListener("click", () => { const p = chatPeerOf(active); if (p) closeChat(p); });

function openLogin(message) {
  if (loginFrame) { show(loginFrame); return; }
  loginFrame = makeFrame("login.html", message ? { message } : {});
  show(loginFrame);
}
function openContacts() {
  if (!contactsFrame) contactsFrame = makeFrame("contacts.html");
  show(contactsFrame);
}
/**
 * Mở màn hình chat. popup=true (tin nhắn/Buzz/cuộc gọi tới): nạp sẵn ở chế độ chạy ngầm, không giật màn hình người dùng
 * đang xem; takeOver=true (Buzz khi đang ở danh bạ, cuộc gọi đến): chuyển hẳn sang màn hình chat.
 */
function openChat(userId, { popup = false, buzz = null, takeOver = false } = {}) {
  let f = chatFrames.get(userId);
  if (!f) {
    const query = { userId };
    if (buzz) Object.assign(query, { buzz: "1", sound: buzz.sound ? "1" : "0", flash: buzz.flash ? "1" : "0" });
    f = makeFrame("chat.html", query);
    chatFrames.set(userId, f);
  }
  if (!popup || takeOver) show(f);
  else renderTopbar();
  return f;
}
function closeChat(userId) {
  const f = chatFrames.get(userId);
  if (!f) return;
  if (activeCall?.peer === userId) { core?.callSignal(userId, activeCall.callId, "end").catch(() => {}); activeCall = null; }
  chatFrames.delete(userId);
  const wasActive = active === f;
  destroyFrame(f);
  if (wasActive) openContacts();
}
function goBack() {
  if (chatPeerOf(active)) { openContacts(); return true; }
  return false;
}

// ---------------------------------------------------------------- Cầu nối cho iframe (thay preload + IPC của Electron)
const CORE_METHODS = new Set([
  "registerStart", "registerVerify", "recoveryStart", "recoveryComplete",
  "contactsView", "refreshContacts", "lookup", "sendFriendRequest", "listRequests", "decideRequest", "removeFriend", "block", "unblock", "listBlocks",
  "createGroup", "renameGroup", "deleteGroup", "moveContact", "changeNick", "changePassword",
  "setPresence", "conversation", "sendMessage", "buzz", "contactById",
  "setAvatar", "removeAvatar", "avatarUrl", "sendImage", "messageImage", "callSignal", "markRead", "unreadCount",
]);
// Như IPC: sao chép giá trị qua lại (màn hình không sửa được trạng thái của lõi), lỗi mang theo code/retryAfterSec.
const clone = (v) => (v === undefined ? v : structuredClone(v));
function frameError(win, e) {
  const err = new win.Error(e?.message ?? String(e));
  err.code = e?.code ?? "ERROR"; err.retryAfterSec = e?.retryAfterSec;
  return err;
}
function broadcast(name, payload) {
  for (const set of listeners.values()) for (const fn of set) {
    try { fn(name, clone(payload)); } catch (e) { console.warn("listener", name, e); }
  }
  if (name === "contacts") renderTopbar();
}
function sendTo(f, name, payload) {
  for (const fn of listeners.get(f) ?? []) { try { fn(name, clone(payload)); } catch (e) { console.warn("listener", name, e); } }
}

window.__ycBridge = {
  /** Gọi từ frame-shim.js trong mỗi iframe trước khi giao diện chạy. */
  attach(win) {
    const f = win.frameElement;
    if (!f || f.parentElement !== stage) throw new Error("Không cho phép");
    const set = new Set();
    listeners.set(f, set);
    const guard = async (fn) => {
      try { return clone(await fn()); } catch (e) { throw frameError(win, e); }
    };
    return {
      call: (method, ...args) => guard(async () => {
        if (!CORE_METHODS.has(method)) throw new Error("Không cho phép: " + method);
        return core[method](...clone(args));
      }),
      app: (action, ...args) => guard(() => appAction(f, action, clone(args))),
      on: (fn) => { set.add(fn); return () => set.delete(fn); },
      viewing: () => isViewing(f),
      mayUseMedia: () => { const p = chatPeerOf(f); return !!p && activeCall?.peer === p; },
      quit: () => { if (PLATFORM === "android") App.exitApp(); },
    };
  },
};

async function appAction(f, action, args) {
  switch (action) {
    case "state": return {
      me: core?.me ?? null, mode: core?.mode ?? "online", statusText: core?.statusText ?? "", online: !!core?.online,
      settings: { ...settings }, iceServers: ICE_SERVERS, platform: PLATFORM,
    };
    case "settings": {
      settings = { ...settings, ...pick(args[0], ["reduceMotion", "buzzVibrate", "buzzSound", "autoOpenChat", "rememberMe", "rememberId", "signInInvisible", "textStyle"]) };
      settings.textStyle = normalizeTextStyle(settings.textStyle);
      await saveSettings(); broadcast("settings", settings); return settings;
    }
    case "login": {
      createCore();
      await core.login(args[0], args[1]);
      settings.lastIdentifier = settings.rememberId === false ? "" : args[0]; await saveSettings();
      return afterLogin();
    }
    case "registerComplete": {
      await core.registerComplete(args[0], args[1], args[2]);
      return afterLogin();
    }
    case "logout": await logout(); return true;
    case "openChat": openChat(String(args[0])); return true;
    case "openContacts": openContacts(); return true;
    case "takeCall": return takeCall(String(args[0]));
    case "callState": {
      const [peer, callId] = args;
      if (callId) activeCall = { peer: String(peer), callId: String(callId) };
      else if (activeCall?.peer === peer) activeCall = null;
      return true;
    }
    case "growForCall": return true; // màn hình điện thoại đã chiếm trọn — không cần mở rộng cửa sổ
    default: throw new Error("Không rõ hành động: " + action);
  }
}
const pick = (o, keys) => Object.fromEntries(Object.entries(o ?? {}).filter(([k]) => keys.includes(k)));

async function afterLogin() {
  core.mode = settings.signInInvisible ? "invisible" : "online";
  await saveSession(core.token);
  openContacts();
  destroyFrame(loginFrame); loginFrame = null;
  core.connect().catch((e) => broadcast("connection", { state: "error", message: e.message }));
  if (NATIVE) LocalNotifications.requestPermissions().catch(() => {});
  return core.me;
}
async function logout(message) {
  const c = core;
  c?.removeAllListeners();
  createCore();
  await clearSession();
  openLogin(message);
  for (const f of chatFrames.values()) destroyFrame(f);
  chatFrames.clear();
  pendingCalls.clear(); activeCall = null;
  destroyFrame(contactsFrame); contactsFrame = null;
  renderTopbar();
  await c?.logout();
}

// ---------------------------------------------------------------- Thông báo trong app & thông báo hệ thống
const banner = document.getElementById("banner");
let bannerTimer = null, bannerPeer = null;
function showBanner(text, peer, { buzz = false } = {}) {
  bannerPeer = peer;
  banner.textContent = text;
  banner.classList.toggle("buzz", buzz);
  banner.hidden = false;
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => { banner.hidden = true; }, 4000);
}
banner.addEventListener("click", () => { banner.hidden = true; if (bannerPeer) openChat(bannerPeer); });

let notifyId = 1;
function systemNotify(title, body, peer) {
  if (!NATIVE) return;
  LocalNotifications.schedule({ notifications: [{ id: notifyId++ % 2_000_000_000, title, body, extra: { peer } }] }).catch(() => {});
}
if (NATIVE) {
  LocalNotifications.addListener("localNotificationActionPerformed", (a) => {
    const peer = a.notification?.extra?.peer;
    if (peer && core?.contactById(peer)) openChat(peer);
  }).catch(() => {});
}
const nickOf = (id) => core?.contactById(id)?.nick ?? "Một người bạn";
const preview = (m) => (m.kind === "image" ? "[Ảnh]" : String(m.body ?? "").replace(/\s+/g, " ").slice(0, 120));

// ---------------------------------------------------------------- Buzz
function shake() {
  if (!settings.reduceMotion) {
    stage.classList.remove("shake"); void stage.offsetWidth; stage.classList.add("shake");
  }
  if (settings.buzzVibrate && NATIVE) Haptics.vibrate({ duration: 450 }).catch(() => {});
}
stage.addEventListener("animationend", () => stage.classList.remove("shake"));
function frameWindowState(f) {
  return f ? { visible: isViewing(f), minimized: !foreground, focused: isViewing(f) } : null;
}
function onBuzz(b) {
  const f = chatFrames.get(b.fromUserId);
  const eff = decideBuzzEffect({ nowMs: Date.now(), expiresAtMs: b.expiresAtMs, window: frameWindowState(f), settings });
  if (!eff.accept) return;
  const nick = nickOf(b.fromUserId);
  if (!foreground) systemNotify("BUZZ!!!", `${nick} vừa Buzz bạn`, b.fromUserId);
  if (eff.open) {
    // Chưa mở chat: mở và rung (đang ở danh bạ thì chuyển hẳn sang màn hình chat).
    openChat(b.fromUserId, { popup: true, buzz: eff, takeOver: foreground && active === contactsFrame });
    if (foreground) { shake(); if (active !== chatFrames.get(b.fromUserId)) showBanner(`BUZZ!!! từ ${nick}`, b.fromUserId, { buzz: true }); }
  } else {
    if (f) sendTo(f, "buzz-received", { fromUserId: b.fromUserId, sound: eff.sound, effect: eff });
    if (eff.shake || (foreground && f && !isViewing(f))) shake();
    if (foreground && !isViewing(f)) showBanner(`BUZZ!!! từ ${nick}`, b.fromUserId, { buzz: true });
  }
  broadcast("buzz-log", { fromUserId: b.fromUserId, effect: eff });
}

// Tin nhắn đến trực tiếp (không phải đồng bộ lịch sử): nạp sẵn màn hình chat (nếu bật tự mở);
// người dùng đang xem chỗ khác → dải thông báo trong app, app đang nằm nền → thông báo hệ thống.
const lastIncoming = new Map(); // peer → tin đến gần nhất (sự kiện "message" phát ngay trước "incoming-message")
function onMessageForNotice(m) { if (m?.dir === "in") lastIncoming.set(m.peer, m); }
function onIncomingMessage({ peer }) {
  const f = chatFrames.get(peer);
  const eff = decideIncomingMessage({ window: frameWindowState(f), settings });
  if (eff.open) openChat(peer, { popup: true });
  renderTopbar();
  const m = lastIncoming.get(peer);
  lastIncoming.delete(peer);
  if (m && !isViewing(chatFrames.get(peer))) {
    if (!foreground) systemNotify(nickOf(peer), preview(m), peer);
    else showBanner(`${nickOf(peer)}: ${preview(m)}`, peer);
  }
  broadcast("incoming-log", { peer, effect: eff });
}

// ---------------------------------------------------------------- Cuộc gọi video/thoại
const pendingCalls = new Map();
let activeCall = null;
const CALL_INVITE_TTL_MS = 45_000;
function onCallSignal(sig) {
  if (sig.self) {
    if (sig.data?.device === core.deviceId()) return;
    const peer = sig.peer;
    if (pendingCalls.get(peer)?.sig.callId === sig.callId) pendingCalls.delete(peer);
    const f = chatFrames.get(peer);
    if (f) sendTo(f, "call-signal", { ...sig, from: peer, kind: "handled-elsewhere" });
    return;
  }
  const peer = sig.from;
  if (!core.contactById(peer)) return;
  if (sig.kind === "invite") {
    if (activeCall && activeCall.callId !== sig.callId) { core.callSignal(peer, sig.callId, "busy").catch(() => {}); return; }
    pendingCalls.set(peer, { sig, at: Date.now() });
    openChat(peer, { popup: true, takeOver: true }); // màn hình đổ chuông nằm trong màn hình chat
    if (!foreground) systemNotify("Cuộc gọi đến", `${nickOf(peer)} đang gọi ${sig.data?.video ? "video" : "thoại"} cho bạn`, peer);
    if (settings.buzzVibrate && NATIVE) Haptics.vibrate({ duration: 300 }).catch(() => {});
  } else if ((sig.kind === "cancel" || sig.kind === "end") && pendingCalls.get(peer)?.sig.callId === sig.callId) {
    pendingCalls.delete(peer);
  }
  const f = chatFrames.get(peer);
  if (f) sendTo(f, "call-signal", sig);
  broadcast("call-log", { peer, kind: sig.kind });
}
function takeCall(peer) {
  const p = pendingCalls.get(peer);
  pendingCalls.delete(peer);
  return p && Date.now() - p.at < CALL_INVITE_TTL_MS ? p.sig : null;
}

// ---------------------------------------------------------------- Vòng đời app (tiền cảnh/hậu cảnh, nút Quay lại)
if (NATIVE) {
  App.addListener("appStateChange", ({ isActive }) => {
    foreground = isActive;
    for (const f of stage.querySelectorAll("iframe.screen")) signalVisibility(f);
    if (isActive) reconnectIfNeeded();
  }).catch(() => {});
  App.addListener("backButton", () => { if (!goBack()) App.minimizeApp().catch(() => {}); }).catch(() => {});
}
let reconnecting = false;
async function reconnectIfNeeded() {
  // Hệ điều hành có thể đã cắt WebSocket khi app nằm nền lâu: kết nối lại nếu sau vài giây vẫn chưa online.
  await new Promise((r) => setTimeout(r, 4000));
  if (reconnecting || !core?.token || core.online || !foreground) return;
  reconnecting = true;
  try { await core.disconnect(); await core.connect(); }
  catch (e) { broadcast("connection", { state: "error", message: e.message }); }
  finally { reconnecting = false; }
}

// ---------------------------------------------------------------- Khởi động
(async () => {
  await loadSettings();
  createCore();
  const token = await loadSession();
  if (token) {
    try { await core.useSession(token); await afterLogin(); }
    catch { await clearSession(); openLogin(); }
  } else openLogin();
  setInterval(() => core?.sweepExpired(), 60_000);
  core?.sweepExpired();
  document.getElementById("splash")?.remove();
})();
