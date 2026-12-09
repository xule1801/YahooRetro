// Tiện ích dùng chung cho các trang renderer.
import { Media, imageInfo, fitWithin, cleanStyle } from "./vendor/contracts.js";
export const yc = window.yc;
export const $ = (sel, root = document) => root.querySelector(sel);
export function el(tag, attrs = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") n.className = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (k === "text") n.textContent = v;
    else n.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children) if (c != null) n.append(c);
  return n;
}
export const MODE_LABEL = { online: "Online", busy: "Bận", away: "Vắng mặt", invisible: "Ẩn", offline: "Offline" };
export const errText = (e) => (e?.retryAfterSec ? `${e.message} (thử lại sau ${e.retryAfterSec} giây)` : e?.message ?? String(e));

export async function applySettings() {
  const st = await yc.app("state");
  document.documentElement.classList.toggle("reduce-motion", !!st.settings.reduceMotion);
  return st;
}
yc.on((name, s) => { if (name === "settings") document.documentElement.classList.toggle("reduce-motion", !!s.reduceMotion); });

/** Âm Buzz tự tạo bằng WebAudio (không dùng tệp âm thanh của bên thứ ba). */
export function playBuzz() {
  try {
    const ctx = new AudioContext();
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = "square"; o.frequency.setValueAtTime(140, ctx.currentTime);
    o.frequency.linearRampToValueAtTime(90, ctx.currentTime + 0.45);
    g.gain.setValueAtTime(0.0001, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.5);
    o.connect(g).connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.52);
    o.onended = () => ctx.close();
  } catch { /* không có thiết bị âm thanh */ }
}

// ------------------------------------------------------------ Ảnh đại diện
export const DEFAULT_AVATAR = "avatar-default.svg";
const avatarCache = new Map(); // `${userId}:${version}` → data URL | null
/** <img> ảnh đại diện; hiện ảnh mặc định trong lúc tải hoặc khi chưa đặt ảnh. */
export function avatarImg(userId, version, cls = "", alt = "") {
  const img = el("img", { class: `avatar ${cls}`, src: DEFAULT_AVATAR, alt, draggable: "false" });
  setAvatarSrc(img, userId, version);
  return img;
}
export async function setAvatarSrc(img, userId, version) {
  const key = `${userId}:${version ?? ""}`;
  img.dataset.avatar = key;
  if (!version) { img.src = DEFAULT_AVATAR; return; }
  if (avatarCache.has(key)) { img.src = avatarCache.get(key) ?? DEFAULT_AVATAR; return; }
  const url = await yc.call("avatarUrl", userId).catch(() => null);
  avatarCache.set(key, url);
  if (img.dataset.avatar === key) img.src = url ?? DEFAULT_AVATAR;
}

// ------------------------------------------------------------ Xử lý ảnh (thu nhỏ, bỏ siêu dữ liệu EXIF/GPS)
async function encode(canvas, type, maxBytes) {
  if (type === "image/png") {
    const b = await canvas.convertToBlob({ type: "image/png" });
    if (b.size <= maxBytes) return b;
  }
  for (let q = 0.9; q >= 0.35; q -= 0.1) {
    const b = await canvas.convertToBlob({ type: "image/jpeg", quality: q });
    if (b.size <= maxBytes) return b;
  }
  throw new Error("Ảnh quá phức tạp, không nén được xuống dung lượng cho phép");
}
async function decode(blob) {
  try { return await createImageBitmap(blob, { imageOrientation: "from-image" }); }
  catch { throw new Error("Không đọc được tệp ảnh này"); }
}
/** Ảnh đại diện: cắt vuông ở giữa, đưa về đúng 256×256 (JPEG). */
export async function makeAvatar(blob) {
  const bmp = await decode(blob);
  const S = Media.AVATAR_SIZE, side = Math.min(bmp.width, bmp.height);
  const c = new OffscreenCanvas(S, S), g = c.getContext("2d");
  g.imageSmoothingQuality = "high";
  g.fillStyle = "#fff"; g.fillRect(0, 0, S, S);
  g.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, S, S);
  bmp.close();
  return new Uint8Array(await (await encode(c, "image/jpeg", Media.AVATAR_MAX_BYTES)).arrayBuffer());
}
/** Ảnh gửi trong chat: thu nhỏ vào khung 640×480 (giữ tỉ lệ, không phóng to). Luôn mã hóa lại để bỏ siêu dữ liệu. */
export async function makeChatImage(blob) {
  const bmp = await decode(blob);
  const { width, height } = fitWithin(bmp.width, bmp.height, Media.IMAGE_MAX_WIDTH, Media.IMAGE_MAX_HEIGHT);
  const c = new OffscreenCanvas(width, height), g = c.getContext("2d");
  g.imageSmoothingQuality = "high";
  const png = blob.type === "image/png" || blob.type === "image/gif";
  if (!png) { g.fillStyle = "#fff"; g.fillRect(0, 0, width, height); }
  g.drawImage(bmp, 0, 0, width, height);
  bmp.close();
  const bytes = new Uint8Array(await (await encode(c, png ? "image/png" : "image/jpeg", Media.IMAGE_MAX_BYTES)).arrayBuffer());
  return { bytes, info: imageInfo(bytes) };
}

// ------------------------------------------------------------ Kiểu chữ
/** Áp kiểu chữ (đã chuẩn hóa) lên phần tử bằng CSSOM — không dùng thuộc tính style (CSP chặn). */
export function applyTextStyle(node, style) {
  const s = cleanStyle(style) ?? {};
  node.style.fontFamily = s.font ? `"${s.font}", "Segoe UI", sans-serif` : "";
  node.style.fontSize = s.size ? `${s.size}pt` : "";
  node.style.color = s.color ?? "";
  node.style.fontWeight = s.bold ? "700" : "";
  node.style.fontStyle = s.italic ? "italic" : "";
  node.style.textDecoration = s.underline ? "underline" : "";
}

// ------------------------------------------------------------ Chuông cuộc gọi (WebAudio, âm tự tạo)
export function startRing({ outgoing = false } = {}) {
  let ctx;
  try { ctx = new AudioContext(); } catch { return () => {}; }
  let stopped = false;
  const beep = () => {
    if (stopped) return;
    const t = ctx.currentTime;
    for (const [i, f] of (outgoing ? [[0, 440]] : [[0, 660], [0.18, 880], [0.36, 660]])) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "sine"; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t + i);
      g.gain.exponentialRampToValueAtTime(outgoing ? 0.06 : 0.12, t + i + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + i + (outgoing ? 0.9 : 0.16));
      o.connect(g).connect(ctx.destination); o.start(t + i); o.stop(t + i + (outgoing ? 0.95 : 0.18));
    }
  };
  beep();
  const timer = setInterval(beep, outgoing ? 3000 : 1600);
  return () => { stopped = true; clearInterval(timer); ctx.close().catch(() => {}); };
}
