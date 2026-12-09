// Logic thuần của client (không phụ thuộc Electron/DOM) — test bằng node --test.
import { TextStyle, cleanStyle } from "../renderer/vendor/contracts.js";

/** Trạng thái hiển thị hợp lệ của mình. Ẩn = không phát hiện diện (bạn bè thấy Offline) nhưng vẫn nhận tin. */
export const MODES = ["online", "busy", "away", "invisible"];
const RANK = { online: 3, busy: 2, away: 1 };

/** Trạng thái của mình → dữ liệu track lên kênh presence (Supabase Realtime). null = Ẩn (không track). */
export function presenceForMode(mode, statusText = "") {
  if (!MODES.includes(mode)) throw new Error("mode không hợp lệ: " + mode);
  if (mode === "invisible") return null;
  return { mode, status: String(statusText ?? "").slice(0, 140) };
}

/**
 * Danh sách bản ghi presence của MỘT người bạn (mỗi máy đang mở là một bản ghi) → trạng thái hiển thị.
 * Không có bản ghi = Offline (kể cả khi người đó Ẩn). Nhiều máy: lấy trạng thái "sẵn sàng" nhất.
 * Dữ liệu từ máy khác không được tin: chỉ nhận mode hợp lệ, cắt status 140 ký tự.
 */
export function presenceFromMetas(metas) {
  let best = null;
  for (const m of metas ?? []) {
    if (!m || !RANK[m.mode]) continue;
    if (!best || RANK[m.mode] > RANK[best.mode]) best = m;
  }
  if (!best) return { mode: "offline", statusText: "" };
  return { mode: best.mode, statusText: typeof best.status === "string" ? best.status.slice(0, 140) : "" };
}

export const PRESENCE_LABEL = { online: "Online", busy: "Bận", away: "Vắng mặt", invisible: "Ẩn", offline: "Offline" };

/**
 * Quyết định hiệu ứng khi nhận Buzz.
 * - Buzz quá hạn: bỏ qua hoàn toàn (không xếp hàng, không phát lại) — thiết kế §3.5.
 * - Cửa sổ chat đang hiển thị: rung một lần (trừ khi giảm chuyển động/tắt rung → nhấp nháy).
 * - CHƯA mở cửa sổ chat: tự mở cửa sổ và rung, như ứng dụng chat cổ điển (yêu cầu chủ dự án 2026-11-20).
 *   Tắt tùy chọn autoOpenChat → chỉ thông báo.
 * - Cửa sổ đang thu nhỏ: chỉ thông báo, không bung ra, không ghi nhớ để rung sau — thiết kế §3.5.
 */
export function decideBuzzEffect({ nowMs, expiresAtMs, window, settings }) {
  if (!(nowMs < expiresAtMs)) return { accept: false, open: false, shake: false, notify: false, sound: false };
  const open = !window && settings.autoOpenChat !== false;
  const visible = open || (!!window && window.visible && !window.minimized);
  const shake = visible && settings.buzzVibrate && !settings.reduceMotion;
  return {
    accept: true,
    open,
    shake,
    notify: !visible,
    sound: settings.buzzSound,
    flash: visible && !shake, // giảm chuyển động/tắt rung: nhấp nháy khung thay cho rung
  };
}

/** Tin nhắn đến trực tiếp: chưa mở cửa sổ chat → tự mở; có cửa sổ nhưng không focus/thu nhỏ → nhấp nháy taskbar. */
export function decideIncomingMessage({ window, settings }) {
  if (!window) return { open: settings.autoOpenChat !== false, flash: false };
  return { open: false, flash: window.minimized || !window.focused };
}

/** Kho tin nhắn theo từng người bạn: chống trùng theo originId/stanzaId, sắp xếp theo giờ server, tự xóa khi hết hạn. */
export class MessageStore {
  constructor(ttlDays = 30) {
    this.ttlMs = ttlDays * 86_400_000;
    this.byPeer = new Map();
  }
  list(peer) { return this.byPeer.get(peer) ?? []; }
  find(peer, key) { return this.list(peer).find((m) => m.originId === key || (m.stanzaId && m.stanzaId === key)); }
  /** Thêm hoặc gộp. Trả về {msg, added}. */
  upsert(m, nowMs) {
    if (m.ts && nowMs - m.ts >= this.ttlMs) return { msg: null, added: false };
    const arr = this.byPeer.get(m.peer) ?? [];
    const existing = arr.find((x) => (m.originId && x.originId === m.originId) || (m.stanzaId && x.stanzaId === m.stanzaId));
    if (existing) {
      if (m.stanzaId && !existing.stanzaId) existing.stanzaId = m.stanzaId;
      if (m.ts && (existing.status === "sending" || !existing.ts)) existing.ts = m.ts;
      if (m.status && rank(m.status) > rank(existing.status)) existing.status = m.status;
      return { msg: existing, added: false };
    }
    arr.push(m);
    arr.sort(byServerTs);
    this.byPeer.set(m.peer, arr);
    return { msg: m, added: true };
  }
  /** Xóa tin đã quá TTL tính từ giờ server nhận. Trả về số tin đã xóa. */
  sweep(nowMs) {
    let n = 0;
    for (const [peer, arr] of this.byPeer) {
      const keep = arr.filter((m) => !m.ts || nowMs - m.ts < this.ttlMs);
      n += arr.length - keep.length;
      if (keep.length) this.byPeer.set(peer, keep); else this.byPeer.delete(peer);
    }
    return n;
  }
  pending() { return [...this.byPeer.values()].flat().filter((m) => m.dir === "out" && m.status === "sending"); }
  clear() { this.byPeer.clear(); }
}
/** Tin chưa có giờ server (đang gửi) xếp cuối, giữ thứ tự chèn. */
function byServerTs(a, b) {
  if (a.ts == null && b.ts == null) return 0;
  if (a.ts == null) return 1;
  if (b.ts == null) return -1;
  return a.ts - b.ts;
}
const rank = (s) => ({ sending: 0, failed: 0, stored: 1, delivered: 2, read: 3 })[s] ?? 0;

const SAVED_KEYS = ["reduceMotion", "buzzVibrate", "buzzSound", "autoOpenChat", "rememberMe", "rememberId", "signInInvisible", "lastIdentifier", "textStyle"];

/** Kiểu chữ mặc định khi gõ tin (lưu trong cài đặt): luôn đủ 6 trường, giá trị lạ → mặc định. */
export function normalizeTextStyle(s) {
  const c = cleanStyle(s) ?? {};
  return { ...TextStyle.DEFAULT, ...c, bold: !!c.bold, italic: !!c.italic, underline: !!c.underline };
}
/**
 * Gộp cài đặt đã lưu với biến môi trường. `insecureTls` (bỏ kiểm tra chứng chỉ — chỉ cho máy thử nghiệm)
 * CHỈ lấy từ biến môi trường của lần chạy hiện tại, không bao giờ đọc/ghi tệp cài đặt.
 */
export function mergeSettings(saved, env, defaults = {}) {
  const s = { apiBase: "http://127.0.0.1:8090", reduceMotion: false, buzzVibrate: true, buzzSound: true, autoOpenChat: true, rememberMe: true, rememberId: true, signInInvisible: false, lastIdentifier: "", ...defaults };
  for (const k of SAVED_KEYS) if (saved && k in saved) s[k] = saved[k];
  if (env.YC_API_BASE) s.apiBase = env.YC_API_BASE;
  s.textStyle = normalizeTextStyle(s.textStyle);
  s.insecureTls = env.YC_DEV_INSECURE_TLS === "1";
  return s;
}
mergeSettings.persistable = (s) => Object.fromEntries(SAVED_KEYS.filter((k) => k in s).map((k) => [k, s[k]]));

/**
 * Chặn kết nối không mã hóa: API (Vercel) và Supabase phải là https:// (Realtime dùng wss://).
 * HTTP chỉ chấp nhận tới máy local (Supabase local khi phát triển/test). Chế độ dev được phép bỏ qua.
 */
export function assertSecureEndpoint(url, insecureDev) {
  const u = new URL(url);
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);
  if (insecureDev) {
    // Chế độ dev/dùng thử tắt kiểm tra chứng chỉ → chỉ an toàn khi máy chủ nằm ngay trên máy này (không qua mạng).
    if (!local) throw new Error(`Chế độ bỏ kiểm tra chứng chỉ (YC_DEV_INSECURE_TLS) chỉ dùng cho máy chủ trên chính máy này, không dùng với ${u.host}.`);
    return;
  }
  if (u.protocol === "https:" || u.protocol === "wss:") return;
  if (u.protocol === "http:" && local) return;
  throw new Error(`Từ chối kết nối không mã hóa tới ${u.protocol}//${u.host}. Máy chủ phải dùng https://.`);
}
