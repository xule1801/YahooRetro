// Lõi phiên chat — chạy trong main process của Electron, trong Node (test) hoặc trong WebView của app di động (apps/mobile).
// Không phụ thuộc DOM/Electron; chỉ dùng API có cả ở Node lẫn trình duyệt (EventEmitter được đóng gói kèm cho bản di động).
// Kiến trúc (docs/decisions/003-vercel-supabase.md):
//   REST  → API trên Vercel (tài khoản, danh bạ, Buzz) — Bearer token phiên của app.
//   Realtime/RPC → Supabase: kênh private "user:<me>" nhận message/receipt/buzz/event;
//                  kênh "presence:<id>" cho trạng thái (mình track, bạn bè nghe); RPC yc_* gửi tin, lịch sử, nhịp tim.
import { EventEmitter } from "node:events";
import { createClient } from "@supabase/supabase-js";
import { presenceForMode, presenceFromMetas, MessageStore, assertSecureEndpoint } from "./model.js";
import { imageInfo, cleanStyle, Media, CallSignal } from "../renderer/vendor/contracts.js";

const HEARTBEAT_MS = 25_000; // server coi offline sau 60 giây không có nhịp tim (Buzz)
const IMAGE_CACHE_MAX = 80; // số ảnh chat giữ trong bộ nhớ (tải lại từ server khi cần)
// Supabase Realtime cho mỗi kết nối tối đa 5 lần track/untrack trong 30 giây (CLIENT_PRESENCE_MAX_CALLS/WINDOW_MS);
// vượt → server ĐÓNG kênh presence ("Client presence rate limit exceeded") và bạn bè thấy mình Offline mãi.
// Client tự giới hạn 4 lần/30 giây, gộp các lần đổi liên tiếp (chỉ gửi trạng thái mới nhất).
const PRESENCE_MAX_CALLS = 4;
const PRESENCE_WINDOW_MS = 30_000;
const PRESENCE_RETRY_MS = 5_000; // kênh presence bị đóng/lỗi → tạo lại sau chừng này
const delay = (ms) => new Promise((r) => { const t = setTimeout(r, ms); t.unref?.(); });

const randomUUID = () => globalThis.crypto.randomUUID();
/** Uint8Array → base64 (Node: Buffer; WebView: btoa theo từng khúc để không tràn ngăn xếp). */
function toB64(u8) {
  if (typeof Buffer !== "undefined") return Buffer.from(u8).toString("base64");
  let bin = "";
  for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(bin);
}
const dataUrl = (mime, b64) => `data:${mime};base64,${b64}`;
/** Bộ đệm LRU đơn giản trên Map (thứ tự chèn). */
function lruSet(map, key, value, max) {
  map.delete(key); map.set(key, value);
  while (map.size > max) map.delete(map.keys().next().value);
}

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error?.message ?? `HTTP ${status}`);
    this.status = status; this.code = body?.error?.code ?? "HTTP_" + status; this.retryAfterSec = body?.error?.retryAfterSec;
  }
}

export class ChatCore extends EventEmitter {
  constructor({ apiBase, ttlDays = 30, now = () => Date.now(), fetchImpl = globalThis.fetch, insecureTls = false } = {}) {
    super();
    assertSecureEndpoint(apiBase, insecureTls);
    this.apiBase = apiBase.replace(/\/$/, "");
    this.now = now; this.fetch = fetchImpl; this.insecureTls = insecureTls;
    this.token = null; this.me = null;
    this.mode = "online"; this.statusText = "";
    this.contacts = { groups: [] };
    this.presence = new Map(); // userId → {mode, statusText}
    this.messages = new MessageStore(ttlDays);
    this.sb = null; this.online = false;
    this.userChannel = null; this.ownPresence = null;
    this.friendChannels = new Map(); // userId → RealtimeChannel presence:<userId>
    this.heartbeatTimer = null;
    this.presenceKey = randomUUID(); // mỗi máy/phiên một khóa presence
    this.presenceCalls = []; // thời điểm các lần track/untrack gần đây (tự giới hạn tần suất)
    this.presenceDirty = false; this.presenceSending = null; this.presenceRetry = null;
    this.avatars = new Map(); // userId → {version, url}
    this.images = new Map(); // originId → data URL (LRU)
    this.outImages = new Map(); // originId → base64 của ảnh đang chờ gửi (để gửi lại khi có mạng)
    this.unread = new Map(); // peer → Set<originId> tin đến chưa xem (nick in đậm trong danh bạ)
    this.readQueue = new Set(); // id tin đã xem lúc mất mạng — báo server khi kết nối lại
  }

  // ------------------------------------------------------------- HTTP API
  async api(method, path, body, headers = {}) {
    let res;
    try {
      res = await this.fetch(this.apiBase + path, {
        method, headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(this.token ? { authorization: `Bearer ${this.token}` } : {}), ...headers },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new ApiError(0, { error: { code: "NETWORK", message: `Không kết nối được máy chủ ${this.apiBase}. Kiểm tra kết nối mạng; nếu vẫn lỗi, báo quản trị viên kiểm tra máy chủ.` } });
    }
    const text = await res.text();
    let data;
    try { data = text ? JSON.parse(text) : undefined; }
    catch {
      // Ví dụ: địa chỉ trỏ nhầm sang một website/ứng dụng khác trả về trang HTML.
      throw new ApiError(res.status, { error: { code: "BAD_SERVER", message: `Địa chỉ ${this.apiBase} không phải máy chủ Zahu!Messenger. Báo quản trị viên kiểm tra địa chỉ máy chủ của bản cài.` } });
    }
    if (!res.ok) {
      if (res.status === 401 && this.token && path !== "/v1/auth/login") this.emit("session-expired");
      throw new ApiError(res.status, data);
    }
    return data;
  }

  // ------------------------------------------------------------- Tài khoản
  registerStart(inviteCode, channel, address) { return this.api("POST", "/v1/registration/start", { inviteCode, channel, address }); }
  registerVerify(registrationId, otp) { return this.api("POST", "/v1/registration/verify", { registrationId, otp }); }
  async registerComplete(verificationToken, password, nick) {
    const r = await this.api("POST", "/v1/registration/complete", { verificationToken, password, nick });
    return this.useSession(r.token);
  }
  async login(identifier, password) {
    const r = await this.api("POST", "/v1/auth/login", { identifier, password });
    return this.useSession(r.token);
  }
  recoveryStart(address) { return this.api("POST", "/v1/auth/recovery/start", { address }); }
  recoveryComplete(recoveryId, otp, newPassword) { return this.api("POST", "/v1/auth/recovery/complete", { recoveryId, otp, newPassword }); }
  async useSession(token) {
    this.token = token;
    this.me = await this.api("GET", "/v1/me");
    return this.me;
  }
  async logout() {
    try { await this.api("POST", "/v1/auth/logout"); } catch { /* phiên có thể đã hết hạn */ }
    const sb = this.sb;
    await this.disconnect();
    try { await sb?.auth.signOut({ scope: "local" }); } catch { /* */ }
    this.token = null; this.me = null; this.messages.clear(); this.presence.clear();
    this.avatars.clear(); this.images.clear(); this.outImages.clear(); this.unread.clear(); this.readQueue.clear();
  }
  async changeNick(nick) { const r = await this.api("PUT", "/v1/me/nick", { nick }); this.me.nick = r.nick; this.emit("me", this.me); return r; }
  changePassword(currentPassword, newPassword) { return this.api("PUT", "/v1/me/password", { currentPassword, newPassword }); }

  // ------------------------------------------------------------- Ảnh đại diện
  /** bytes: JPEG/PNG đúng 256×256 (renderer đã cắt/thu nhỏ). */
  async setAvatar(bytes) {
    const u8 = new Uint8Array(bytes);
    const info = imageInfo(u8);
    if (!info || info.width !== Media.AVATAR_SIZE || info.height !== Media.AVATAR_SIZE) throw new Error(`Ảnh đại diện phải là ảnh ${Media.AVATAR_SIZE}×${Media.AVATAR_SIZE}`);
    if (u8.length > Media.AVATAR_MAX_BYTES) throw new Error("Ảnh đại diện quá lớn");
    const b64 = toB64(u8);
    const r = await this.api("PUT", "/v1/me/avatar", { data: b64 });
    this.me.avatarVersion = r.avatarVersion;
    this.avatars.set(this.me.userId, { version: r.avatarVersion, url: dataUrl(info.mime, b64) });
    this.emit("me", this.me);
    return r;
  }
  async removeAvatar() {
    await this.api("DELETE", "/v1/me/avatar");
    this.me.avatarVersion = null; this.avatars.delete(this.me.userId);
    this.emit("me", this.me);
  }
  /** Ảnh đại diện dạng data URL (null nếu chưa đặt). Đệm theo phiên bản; đổi ảnh → phiên bản mới → tải lại. */
  async avatarUrl(userId) {
    const version = userId === this.me?.userId ? this.me.avatarVersion : this.contactById(userId)?.avatarVersion;
    if (!version) return null;
    const hit = this.avatars.get(userId);
    if (hit?.version === version) return hit.url;
    try {
      const r = await this.api("GET", `/v1/users/${userId}/avatar`);
      const url = dataUrl(r.mime, r.data);
      this.avatars.set(userId, { version: r.avatarVersion ?? version, url });
      return url;
    } catch (e) { if (e.status === 404) return null; throw e; }
  }

  // ------------------------------------------------------------- Danh bạ
  async refreshContacts() {
    this.contacts = await this.api("GET", "/v1/contacts");
    this.syncFriendChannels();
    this.emit("contacts", this.contactsView());
    return this.contactsView();
  }
  contactsView() {
    return {
      groups: this.contacts.groups.map((g) => ({
        ...g, contacts: g.contacts.map((c) => ({ ...c, ...(this.presence.get(c.userId) ?? { mode: "offline", statusText: "" }), unread: this.unread.get(c.userId)?.size ?? 0 })),
      })),
    };
  }
  friendIds() { return this.contacts.groups.flatMap((g) => g.contacts.map((c) => c.userId)); }
  contactById(userId) { for (const g of this.contacts.groups) for (const c of g.contacts) if (c.userId === userId) return c; return null; }
  lookup(nick) { return this.api("GET", `/v1/users/lookup?nick=${encodeURIComponent(nick)}`); }
  sendFriendRequest(toUserId) { return this.api("POST", "/v1/friend-requests", { toUserId }, { "idempotency-key": randomUUID() }); }
  async listRequests() {
    const [incoming, outgoing] = await Promise.all([this.api("GET", "/v1/friend-requests?direction=in"), this.api("GET", "/v1/friend-requests?direction=out")]);
    return { incoming: incoming.requests, outgoing: outgoing.requests };
  }
  async decideRequest(requestId, action) { await this.api("POST", `/v1/friend-requests/${requestId}/${action}`, {}); await this.refreshContacts(); }
  async removeFriend(userId) { await this.api("DELETE", `/v1/friends/${userId}`); await this.refreshContacts(); }
  async block(userId) { await this.api("POST", "/v1/blocks", { userId }); await this.refreshContacts(); }
  async unblock(userId) { await this.api("DELETE", `/v1/blocks/${userId}`); }
  listBlocks() { return this.api("GET", "/v1/blocks"); }
  async createGroup(name) { const r = await this.api("POST", "/v1/groups", { name }); await this.refreshContacts(); return r; }
  async renameGroup(groupId, name) { await this.api("PATCH", `/v1/groups/${groupId}`, { name }); await this.refreshContacts(); }
  async deleteGroup(groupId) { await this.api("DELETE", `/v1/groups/${groupId}`); await this.refreshContacts(); }
  async moveContact(userId, groupId) { await this.api("PUT", `/v1/contacts/${userId}/group`, { groupId }); await this.refreshContacts(); }

  // ------------------------------------------------------------- Kết nối Realtime
  async connect() {
    if (this.sb) return;
    await this.refreshContacts();
    const s = await this.api("POST", "/v1/realtime/session");
    assertSecureEndpoint(s.url, this.insecureTls);
    const sb = createClient(s.url, s.publishableKey, {
      auth: { persistSession: false, autoRefreshToken: true, detectSessionInUrl: false },
    });
    this.sb = sb;
    const { error } = await sb.auth.setSession({ access_token: s.accessToken, refresh_token: s.refreshToken });
    if (error) { this.sb = null; throw new ApiError(401, { error: { code: "UNAUTHENTICATED", message: "Không mở được kết nối realtime" } }); }
    await sb.realtime.setAuth(s.accessToken);
    // supabase-js tự làm mới token trước khi hết hạn và cập nhật cho Realtime. Không làm mới được
    // (phiên app bị thu hồi) → kiểm tra lại phiên qua API: 401 sẽ phát "session-expired".
    sb.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT" && this.sb === sb && this.token) this.api("GET", "/v1/me").catch(() => {});
    });

    const ch = sb.channel(`user:${this.me.userId}`, { config: { private: true } });
    ch.on("broadcast", { event: "*" }, (m) => { try { this.onBroadcast(m.event, m.payload); } catch (e) { this.emit("warn", String(e)); } });
    this.userChannel = ch;
    ch.subscribe((status, err) => {
      if (this.sb !== sb) return;
      if (status === "SUBSCRIBED") this.onOnline().catch((e) => this.emit("warn", String(e)));
      else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        this.online = false; this.markAllOffline();
        this.emit("connection", { state: "reconnecting", message: err?.message });
      } else if (status === "CLOSED") { this.online = false; this.emit("connection", { state: "offline" }); }
    });
    this.heartbeatTimer = setInterval(() => this.heartbeat().catch(() => {}), HEARTBEAT_MS);
  }

  async onOnline() {
    const first = !this.online;
    this.online = true;
    this.emit("connection", { state: "online" });
    if (!first) return;
    this.ensureOwnPresence();
    this.syncFriendChannels();
    await this.sendOwnPresence();
    await this.flushReads();
    await this.syncHistory().catch((e) => this.emit("warn", "history: " + e.message));
    await this.resendPending();
  }

  async disconnect() {
    const sb = this.sb; this.sb = null; this.online = false;
    clearInterval(this.heartbeatTimer); this.heartbeatTimer = null;
    clearTimeout(this.presenceRetry); this.presenceRetry = null;
    this.presenceCalls = []; // kết nối mới → server đếm hạn mức lại từ đầu
    if (sb) {
      // Báo offline ngay để Buzz tới mình bị từ chối (không chờ 60 giây hết nhịp tim).
      await Promise.race([sb.rpc("yc_heartbeat", { p_mode: "offline" }), new Promise((r) => setTimeout(r, 1500))]).catch(() => {});
      try { await sb.removeAllChannels(); } catch { /* */ }
      try { sb.realtime.disconnect(); } catch { /* */ }
      try { await sb.auth.stopAutoRefresh(); } catch { /* */ }
    }
    this.userChannel = null; this.ownPresence = null; this.friendChannels.clear();
    this.markAllOffline();
  }
  markAllOffline() { this.presence.clear(); this.emit("contacts", this.contactsView()); }

  // ------------------------------------------------------------- Hiện diện
  ensureOwnPresence() {
    if (!this.sb || this.ownPresence) return;
    const sb = this.sb;
    const ch = sb.channel(`presence:${this.me.userId}`, { config: { private: true, presence: { key: this.presenceKey } } });
    // sent: trạng thái đã track thành công trên kênh này ("null" = chưa track gì = với bạn bè là Offline/Ẩn).
    const op = { ch, sent: "null" };
    ch.on("presence", { event: "sync" }, () => {});
    // Server từ chối/đóng kênh (vượt giới hạn, lỗi quyền…) → bỏ kênh, tạo lại và gửi lại trạng thái.
    ch.on("system", {}, (m) => { if (m?.status === "error" && this.ownPresence === op) this.dropOwnPresence(op); });
    // Không treo mãi nếu chưa vào được kênh (mất mạng): sau 10 giây vẫn đi tiếp, lần đổi trạng thái sau sẽ thử lại.
    op.ready = new Promise((resolve) => {
      ch.subscribe((st) => {
        if (st === "SUBSCRIBED") resolve();
        else if ((st === "CLOSED" || st === "CHANNEL_ERROR") && this.ownPresence === op && this.sb === sb) this.dropOwnPresence(op);
      });
      delay(10_000).then(resolve);
    });
    this.ownPresence = op;
  }
  dropOwnPresence(op) {
    if (this.ownPresence !== op) return;
    this.ownPresence = null;
    this.sb?.removeChannel(op.ch).catch(() => {});
    clearTimeout(this.presenceRetry);
    this.presenceRetry = setTimeout(() => { this.presenceRetry = null; this.sendOwnPresence().catch(() => {}); }, PRESENCE_RETRY_MS);
    this.presenceRetry.unref?.();
  }
  /** Chờ bao lâu nữa mới được track/untrack mà không vượt giới hạn của server (0 = gửi ngay). */
  presenceWaitMs(now = Date.now()) {
    this.presenceCalls = this.presenceCalls.filter((t) => now - t < PRESENCE_WINDOW_MS);
    return this.presenceCalls.length < PRESENCE_MAX_CALLS ? 0 : PRESENCE_WINDOW_MS - (now - this.presenceCalls[0]) + 50;
  }
  /** Nghe presence của từng người bạn; thêm/bỏ kênh khi danh bạ đổi. */
  syncFriendChannels() {
    if (!this.sb || !this.online) return;
    const want = new Set(this.friendIds());
    for (const [id, ch] of this.friendChannels) {
      if (!want.has(id)) { this.sb.removeChannel(ch).catch(() => {}); this.friendChannels.delete(id); this.presence.delete(id); }
    }
    for (const id of want) {
      if (this.friendChannels.has(id)) continue;
      const ch = this.sb.channel(`presence:${id}`, { config: { private: true, presence: { key: this.presenceKey } } });
      const update = () => {
        const p = presenceFromMetas(Object.values(ch.presenceState()).flat());
        const prev = this.presence.get(id);
        if (prev && prev.mode === p.mode && prev.statusText === p.statusText) return;
        this.presence.set(id, p);
        this.emit("presence", { userId: id, ...p });
        this.emit("contacts", this.contactsView());
      };
      ch.on("presence", { event: "sync" }, update);
      ch.subscribe((st) => { if (st !== "SUBSCRIBED" && st !== "CLOSED") { this.presence.delete(id); } });
      this.friendChannels.set(id, ch);
    }
  }
  async setPresence(mode, statusText = this.statusText) {
    presenceForMode(mode); // kiểm tra hợp lệ
    this.mode = mode; this.statusText = String(statusText ?? "").slice(0, 140);
    // Đổi trạng thái liên tục: gửi ngay nếu còn hạn mức, không thì chờ (không làm treo giao diện).
    await Promise.race([this.sendOwnPresence(), delay(3000)]);
    this.emit("me-presence", { mode: this.mode, statusText: this.statusText });
  }
  /** Gửi trạng thái HIỆN TẠI của mình lên kênh presence. Gọi chồng nhau → một vòng gửi duy nhất, luôn gửi bản mới nhất. */
  async sendOwnPresence() {
    if (!this.sb || !this.online) return;
    await this.heartbeat().catch(() => {});
    this.presenceDirty = true;
    if (this.presenceSending) return this.presenceSending;
    this.presenceSending = (async () => {
      try {
        while (this.presenceDirty && this.sb && this.online) {
          this.presenceDirty = false;
          this.ensureOwnPresence();
          const op = this.ownPresence;
          await op.ready;
          if (this.ownPresence !== op) { this.presenceDirty = true; continue; }
          const p = presenceForMode(this.mode, this.statusText);
          const key = JSON.stringify(p);
          if (op.sent === key) continue;
          const wait = this.presenceWaitMs();
          if (wait > 0) { this.presenceDirty = true; await delay(wait); continue; }
          this.presenceCalls.push(Date.now());
          // Ẩn: rút presence (bạn bè thấy Offline). Kênh user:<me> vẫn mở để nhận tin.
          const r = p === null ? await op.ch.untrack() : await op.ch.track(p);
          if (r === "ok") op.sent = key;
        }
      } finally { this.presenceSending = null; }
    })();
    return this.presenceSending;
  }
  heartbeat() {
    if (!this.sb) return Promise.resolve();
    return this.sb.rpc("yc_heartbeat", { p_mode: this.online ? this.mode : "offline" }).then(({ error }) => {
      if (error?.message === "UNAUTHENTICATED") this.api("GET", "/v1/me").catch(() => {});
    });
  }

  // ------------------------------------------------------------- Sự kiện từ server
  onBroadcast(event, p) {
    if (event === "message") return this.onMessage(p);
    if (event === "receipt") return this.updateStatus(p.peer, p.originId, "delivered");
    if (event === "seen") {
      if (typeof p?.peer !== "string" || typeof p.originId !== "string") return;
      if (p.self === true) { if (this.unread.get(p.peer)?.delete(p.originId)) this.emitUnread(p.peer); return; } // đã xem trên máy khác của mình
      return this.updateStatus(p.peer, p.originId, "read");
    }
    if (event === "buzz") {
      if (p?.from && p.id) this.emit("buzz", { fromUserId: p.from, buzzId: p.id, expiresAtMs: Date.parse(p.expires) });
      return;
    }
    if (event === "event") return this.onServerEvent(p?.type);
    if (event === "call") {
      if (typeof p?.from === "string" && typeof p.callId === "string" && CallSignal.includes(p.kind)) {
        this.emit("call-signal", { from: p.from, callId: p.callId, kind: p.kind, data: p.data ?? {}, self: p.self === true, peer: p.peer });
      }
    }
  }
  /** Tin đến trực tiếp (realtime). Tin của chính mình gửi từ máy khác cũng tới đây (đồng bộ nhiều máy). */
  onMessage(p) {
    if (!p?.id || !p.originId || typeof p.body !== "string") return;
    const ts = Date.parse(p.ts);
    const extra = messageExtra(p.kind, p.style, p.image);
    if (p.from === this.me?.userId) {
      const { msg, added } = this.messages.upsert({ peer: p.to, originId: p.originId, stanzaId: p.id, dir: "out", body: p.body, ts, status: "stored", ...extra }, this.now());
      if (msg) this.emit(added ? "message" : "message-status", { ...msg });
      return;
    }
    const { msg, added } = this.messages.upsert({ peer: p.from, originId: p.originId, stanzaId: p.id, dir: "in", body: p.body, ts, status: "delivered", ...extra }, this.now());
    if (added) {
      this.addUnread(p.from, p.originId);
      this.emit("message", { ...msg });
      this.emit("incoming-message", { peer: p.from }); // chỉ tin đến trực tiếp (không phải đồng bộ lịch sử) → có thể bật cửa sổ chat
    }
    this.ackDelivered([p.id]);
  }
  /** Xác nhận đã chuyển — trừ khi đang Ẩn (receipt sẽ làm lộ là đang kết nối). */
  ackDelivered(ids) {
    if (!ids.length || this.mode === "invisible" || !this.sb) return;
    this.sb.rpc("yc_ack_delivered", { p_ids: ids }).then(() => {}, () => {});
  }
  onServerEvent(type) {
    this.emit("server-event", { type });
    if (type === "session.revoked") { this.emit("session-expired"); return; }
    if (["friend.accepted", "friend.removed", "contacts.changed", "nick.changed"].includes(type)) this.refreshContacts().catch(() => {});
    if (type === "friend.request") this.emit("requests-changed");
  }
  updateStatus(peer, originId, status, error) {
    const m = this.messages.find(peer, originId);
    if (!m) return;
    if (status === "failed") { m.status = "failed"; m.error = error; } else this.messages.upsert({ peer, originId, status }, this.now());
    this.emit("message-status", { ...m });
  }

  // ------------------------------------------------------------- Tin nhắn
  conversation(userId) { return this.messages.list(userId).map((m) => ({ ...m })); }
  /** style: kiểu chữ của người gửi (phông, cỡ, màu, đậm/nghiêng/gạch chân) — người nhận thấy đúng kiểu này. */
  async sendMessage(userId, text, style = null) {
    const body = String(text).slice(0, 4000);
    if (!body.trim()) throw new Error("Tin nhắn trống");
    const contact = this.contactById(userId);
    if (!contact) throw new ApiError(403, { error: { code: "NOT_FRIENDS", message: "Chỉ nhắn được cho bạn bè" } });
    const originId = randomUUID();
    const { msg } = this.messages.upsert({ peer: userId, originId, dir: "out", body, status: "sending", kind: "text", style: cleanStyle(style) }, this.now());
    this.emit("message", { ...msg });
    await this.transmit(msg);
    return { ...msg };
  }
  /** Gửi ảnh (renderer đã thu nhỏ về tối đa 640×480). Kiểm tra lại ở đây và ở server. */
  async sendImage(userId, bytes, caption = "") {
    const u8 = new Uint8Array(bytes);
    const info = imageInfo(u8);
    if (!info) throw new Error("Chỉ gửi được ảnh JPEG hoặc PNG");
    if (info.width > Media.IMAGE_MAX_WIDTH || info.height > Media.IMAGE_MAX_HEIGHT) throw new Error(`Ảnh tối đa ${Media.IMAGE_MAX_WIDTH}×${Media.IMAGE_MAX_HEIGHT}`);
    if (u8.length > Media.IMAGE_MAX_BYTES) throw new Error("Ảnh quá lớn");
    if (!this.contactById(userId)) throw new ApiError(403, { error: { code: "NOT_FRIENDS", message: "Chỉ nhắn được cho bạn bè" } });
    const originId = randomUUID();
    const b64 = toB64(u8);
    this.outImages.set(originId, b64);
    lruSet(this.images, originId, dataUrl(info.mime, b64), IMAGE_CACHE_MAX);
    const image = { mime: info.mime, width: info.width, height: info.height, bytes: u8.length };
    const { msg } = this.messages.upsert({ peer: userId, originId, dir: "out", body: String(caption ?? "").slice(0, Media.CAPTION_MAX_CHARS), status: "sending", kind: "image", image }, this.now());
    this.emit("message", { ...msg });
    await this.transmit(msg);
    return { ...msg };
  }
  /** Ảnh của một tin (data URL). Tải từ server khi chưa có trong bộ đệm. */
  async messageImage(peer, originId) {
    const hit = this.images.get(originId);
    if (hit) { lruSet(this.images, originId, hit, IMAGE_CACHE_MAX); return hit; }
    const m = this.messages.find(peer, originId);
    if (!m || m.kind !== "image" || !m.stanzaId || !this.sb) return null;
    const { data, error } = await this.sb.rpc("yc_message_image", { p_id: m.stanzaId });
    if (error) return null;
    const url = dataUrl(data.mime, data.data);
    lruSet(this.images, originId, url, IMAGE_CACHE_MAX);
    return url;
  }
  /** Gửi lên server; kết quả là xác nhận "đã lưu" kèm giờ server. Lỗi mạng: giữ "sending", gửi lại khi kết nối lại. */
  async transmit(m) {
    if (m.kind === "image") return this.transmitImage(m);
    if (!this.sb || !this.online) return;
    const { data, error } = await this.sb.rpc("yc_send_message", { p_to: m.peer, p_origin_id: m.originId, p_body: m.body, ...(m.style ? { p_style: m.style } : {}) });
    if (error) {
      if (error.message === "NOT_FRIENDS") this.updateStatus(m.peer, m.originId, "failed", "Không còn là bạn bè");
      else if (error.message === "INVALID_INPUT") this.updateStatus(m.peer, m.originId, "failed", "Không gửi được");
      else if (error.message === "UNAUTHENTICATED") this.api("GET", "/v1/me").catch(() => {});
      return;
    }
    this.messages.upsert({ peer: m.peer, originId: m.originId, stanzaId: data.id, ts: Date.parse(data.ts), status: "stored" }, this.now());
    const cur = this.messages.find(m.peer, m.originId);
    if (cur) this.emit("message-status", { ...cur });
  }
  async transmitImage(m) {
    const data = this.outImages.get(m.originId);
    if (!data) { this.updateStatus(m.peer, m.originId, "failed", "Ảnh không còn trong bộ nhớ"); return; }
    try {
      const r = await this.api("POST", "/v1/messages/image", { toUserId: m.peer, originId: m.originId, data, ...(m.body ? { caption: m.body } : {}) });
      this.outImages.delete(m.originId);
      this.messages.upsert({ peer: m.peer, originId: m.originId, stanzaId: r.id, ts: Date.parse(r.ts), status: "stored" }, this.now());
      const cur = this.messages.find(m.peer, m.originId);
      if (cur) this.emit("message-status", { ...cur });
    } catch (e) {
      if (e.status === 0) return; // mất mạng: gửi lại khi kết nối lại
      this.outImages.delete(m.originId);
      this.updateStatus(m.peer, m.originId, "failed", e.code === "NOT_FRIENDS" ? "Không còn là bạn bè" : e.message);
    }
  }
  /** Gửi lại tin chưa được server xác nhận, giữ nguyên originId → server không lưu bản trùng. */
  async resendPending() {
    for (const m of this.messages.pending()) await this.transmit(m).catch(() => {});
  }
  /** Đồng bộ lịch sử (server chỉ trả tin trong hạn 30 ngày), phân trang theo (ts, id). */
  async syncHistory() {
    if (!this.sb) return;
    let after = null, afterId = null;
    for (let page = 0; page < 50; page++) {
      const { data, error } = await this.sb.rpc("yc_history", { p_after_ts: after, p_after_id: afterId, p_limit: 500 });
      if (error) throw new Error(error.message);
      const toAck = [];
      const touched = new Set();
      for (const r of data) {
        const out = r.sender_id === this.me.userId;
        const peer = out ? r.recipient_id : r.sender_id;
        const { msg, added } = this.messages.upsert({
          peer, originId: r.origin_id, stanzaId: r.id, dir: out ? "out" : "in", body: r.body, ts: Date.parse(r.ts),
          status: out ? (r.read ? "read" : r.delivered ? "delivered" : "stored") : "delivered", ...messageExtra(r.kind, r.style, r.image),
        }, this.now());
        if (added && msg) this.emit("message", { ...msg });
        else if (out && r.read && msg) this.emit("message-status", { ...msg });
        if (!out && msg) {
          const set = this.unread.get(peer) ?? new Set();
          const had = set.has(r.origin_id);
          if (r.read || this.readQueue.has(r.id)) set.delete(r.origin_id); else set.add(r.origin_id);
          if (set.size) this.unread.set(peer, set); else this.unread.delete(peer);
          if (had !== set.has(r.origin_id)) touched.add(peer);
        }
        if (!out && !r.delivered) toAck.push(r.id);
      }
      this.ackDelivered(toAck);
      if (touched.size) this.emit("contacts", this.contactsView());
      if (data.length < 500) break;
      after = data.at(-1).ts; afterId = data.at(-1).id;
    }
    this.emit("history-synced");
  }
  sweepExpired() {
    const n = this.messages.sweep(this.now());
    if (n) {
      for (const [peer, set] of this.unread) {
        for (const oid of set) if (!this.messages.find(peer, oid)) set.delete(oid);
        if (!set.size) this.unread.delete(peer);
      }
      this.emit("messages-expired", n);
      this.emit("contacts", this.contactsView());
    }
    return n;
  }

  // ------------------------------------------------------------- Đã xem / chưa đọc
  addUnread(peer, originId) {
    const set = this.unread.get(peer) ?? new Set();
    set.add(originId); this.unread.set(peer, set);
    this.emitUnread(peer);
  }
  emitUnread(peer) {
    if (!this.unread.get(peer)?.size) this.unread.delete(peer);
    this.emit("contacts", this.contactsView());
  }
  /** Số tin chưa xem từ một người bạn. */
  unreadCount(peer) { return this.unread.get(peer)?.size ?? 0; }
  /**
   * Cửa sổ chat đang hiển thị và được focus → các tin đến đã được xem: bỏ in đậm nick trong danh bạ và báo "đã xem"
   * cho người gửi. Đang Ẩn: server ghi nhận đã đọc (đồng bộ các máy của mình) nhưng KHÔNG báo cho người gửi.
   */
  markRead(peer) {
    const set = this.unread.get(peer);
    if (!set?.size) return 0;
    const ids = [];
    for (const oid of set) { const m = this.messages.find(peer, oid); if (m?.stanzaId) ids.push(m.stanzaId); }
    this.unread.delete(peer);
    this.emit("contacts", this.contactsView());
    for (const id of ids) this.readQueue.add(id);
    this.flushReads().catch(() => {});
    return ids.length;
  }
  async flushReads() {
    if (!this.sb || !this.online || !this.readQueue.size) return;
    const ids = [...this.readQueue];
    const hidden = this.mode === "invisible";
    for (let i = 0; i < ids.length; i += 500) {
      const part = ids.slice(i, i + 500);
      const { error } = await this.sb.rpc("yc_ack_read", { p_ids: part, p_hidden: hidden });
      if (error) { if (error.message === "UNAUTHENTICATED") this.api("GET", "/v1/me").catch(() => {}); return; }
      for (const id of part) this.readQueue.delete(id);
    }
  }

  // ------------------------------------------------------------- Buzz
  async buzz(userId) {
    try {
      await this.api("POST", "/v1/buzz", { toUserId: userId }, { "idempotency-key": randomUUID() });
      return { ok: true };
    } catch (e) {
      if (e instanceof ApiError) return { ok: false, code: e.code, message: e.message, retryAfterSec: e.retryAfterSec };
      throw e;
    }
  }

  // ------------------------------------------------------------- Cuộc gọi (tín hiệu WebRTC qua server)
  /** kind: invite | accept | decline | cancel | busy | end | ice. data: SDP/ICE (không lưu ở server). */
  async callSignal(userId, callId, kind, data = {}) {
    if (!CallSignal.includes(kind)) throw new Error("Tín hiệu không hợp lệ");
    if (!this.sb) throw new ApiError(0, { error: { code: "NETWORK", message: "Chưa kết nối máy chủ" } });
    const { error } = await this.sb.rpc("yc_call_signal", { p_to: userId, p_call_id: callId, p_kind: kind, p_data: { ...data, device: this.presenceKey } });
    if (error) {
      if (error.message === "UNAUTHENTICATED") this.api("GET", "/v1/me").catch(() => {});
      throw new ApiError(error.message === "NOT_FRIENDS" ? 403 : 400, { error: { code: error.message, message: error.message === "NOT_FRIENDS" ? "Chỉ gọi được cho bạn bè" : "Không gửi được tín hiệu cuộc gọi" } });
    }
  }
  /** Khóa riêng của máy này (để bỏ qua tín hiệu "self" do chính máy này gửi). */
  deviceId() { return this.presenceKey; }
}

/** Trường bổ sung của tin (loại, kiểu chữ, thông tin ảnh) — dữ liệu từ máy khác: chuẩn hóa lại. */
function messageExtra(kind, style, image) {
  if (kind === "image" && image && Number.isInteger(image.width) && Number.isInteger(image.height)) {
    return { kind: "image", image: { mime: image.mime === "image/png" ? "image/png" : "image/jpeg", width: image.width, height: image.height, bytes: image.bytes } };
  }
  return { kind: "text", style: cleanStyle(style) };
}
