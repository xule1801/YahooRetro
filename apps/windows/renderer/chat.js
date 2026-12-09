import { yc, $, el, errText, MODE_LABEL, applySettings, playBuzz, setAvatarSrc, makeChatImage, applyTextStyle } from "./common.js";
import { renderRich, buildPicker } from "./smileys.js";
import { createCall } from "./call.js";
import { TextStyle, cleanStyle } from "./vendor/contracts.js";

const params = new URLSearchParams(location.search);
const peer = params.get("userId");
const st = await applySettings();
const myNick = () => st.me?.nick ?? "Tôi";
let contact = await yc.call("contactById", peer);
// Đã lưu ở server / đã tới máy bạn → "đã gửi"; bạn mở xem → "đã xem" (bạn đang Ẩn thì không bao giờ báo "đã xem").
const STATE_LABEL = { sending: "đang gửi…", stored: "đã gửi", delivered: "đã gửi", read: "đã xem", failed: "không gửi được" };

function header() {
  if (!contact) { $("#peer-nick").textContent = "(không còn trong danh bạ)"; return; }
  const view = findInView(contact.userId);
  const mode = view?.mode ?? "offline";
  $("#peer-nick").textContent = contact.nick;
  $("#peer-dot").className = `dot ${mode}`;
  $("#peer-st").textContent = `${MODE_LABEL[mode]}${view?.statusText ? " — " + view.statusText : ""}`;
  // Bạn Offline hoặc đang Ẩn (với mình cũng là Offline): không gọi video/thoại được.
  call.setAvailable(mode !== "offline");
  document.title = `${contact.nick} — Chat`;
  $("#peer-avatar").alt = `Hình đại diện của ${contact.nick}`;
  setAvatarSrc($("#peer-avatar"), contact.userId, contact.avatarVersion);
}
let lastView = null;
const findInView = (id) => lastView?.groups.flatMap((g) => g.contacts).find((c) => c.userId === id);

// ------------------------------------------------------------ Lịch sử
const rows = new Map(); // originId → element
const fmt = (ts) => (ts ? new Date(ts).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" }) : "");
function imageNode(m) {
  const w = m.image?.width ?? 1, h = m.image?.height ?? 1;
  const img = el("img", { class: "chat-img", alt: m.body ? `Ảnh: ${m.body}` : "Ảnh", width: String(w), height: String(h), draggable: "false" });
  img.style.aspectRatio = `${w} / ${h}`;
  yc.call("messageImage", m.peer, m.originId).then((url) => {
    if (url) img.src = url; else img.classList.add("missing");
    const hist = $("#history");
    if (hist.scrollHeight - hist.scrollTop - hist.clientHeight < h + 60) hist.scrollTop = hist.scrollHeight;
  }, () => img.classList.add("missing"));
  img.addEventListener("click", () => { if (img.src) { $("#lightbox-img").src = img.src; $("#lightbox").classList.remove("hidden"); } });
  return el("div", { class: "img-wrap" }, img, m.body ? el("div", { class: "caption", text: m.body }) : null);
}
function msgNode(m) {
  let body;
  if (m.kind === "image") body = imageNode(m);
  else {
    body = el("span", { class: "body" });
    renderRich(body, m.body);
    applyTextStyle(body, m.style);
  }
  return el("div", { class: `msg ${m.dir}${m.kind === "image" ? " has-img" : ""}`, "data-origin": m.originId },
    el("span", { class: "who", text: (m.dir === "out" ? myNick() : contact?.nick ?? "Bạn") + ": " }), body,
    el("span", { class: "time", text: fmt(m.ts) }),
    stateNode(m));
}
const stateNode = (m) => m.dir === "out"
  ? el("span", { class: `state ${m.status}`, text: m.status === "failed" ? `${STATE_LABEL.failed}${m.error ? " (" + m.error + ")" : ""}` : STATE_LABEL[m.status] ?? "" }) : null;
function upsert(m) {
  const h = $("#history");
  const atBottom = h.scrollHeight - h.scrollTop - h.clientHeight < 40;
  const old = rows.get(m.originId);
  // Ảnh đã hiển thị: chỉ cập nhật trạng thái, không dựng lại (tránh tải lại ảnh).
  if (old && m.kind === "image") {
    const s = stateNode(m);
    if (s) old.querySelector(".state")?.replaceWith(s);
    old.querySelector(".time").textContent = fmt(m.ts);
    return;
  }
  const node = msgNode(m);
  if (old) old.replaceWith(node); else h.append(node);
  rows.set(m.originId, node);
  if (atBottom || m.dir === "out") h.scrollTop = h.scrollHeight;
}
// Tin đến đã được xem khi cửa sổ chat đang hiển thị và được focus (cửa sổ tự bật lên nhưng chưa bấm vào: chưa xem).
const viewing = () => document.visibilityState === "visible" && document.hasFocus();
function markRead() { if (viewing()) yc.call("markRead", peer).catch(() => {}); }
window.addEventListener("focus", markRead);
document.addEventListener("visibilitychange", markRead);
function sysline(text, cls = "sysline") { const h = $("#history"); h.append(el("div", { class: cls, text })); h.scrollTop = h.scrollHeight; }
async function loadHistory() {
  $("#history").replaceChildren(); rows.clear();
  for (const m of await yc.call("conversation", peer)) upsert(m);
  sysline("Tin nhắn tự xóa sau 30 ngày kể từ khi máy chủ nhận. Ảnh chụp màn hình hoặc bản sao bạn tự lưu không bị xóa.");
}

// ------------------------------------------------------------ Kiểu chữ (lưu thành mặc định cho các lần sau)
let textStyle = st.settings.textStyle ?? { ...TextStyle.DEFAULT };
for (const f of TextStyle.FONTS) $("#fmt-font").append(el("option", { value: f, text: f }));
for (const s of TextStyle.SIZES) $("#fmt-size").append(el("option", { value: String(s), text: String(s) }));
function showStyle() {
  $("#fmt-font").value = textStyle.font; $("#fmt-size").value = String(textStyle.size); $("#fmt-color").value = textStyle.color;
  for (const k of ["bold", "italic", "underline"]) {
    $(`#fmt-${k}`).setAttribute("aria-pressed", String(!!textStyle[k]));
    $(`#fmt-${k}`).classList.toggle("on", !!textStyle[k]);
  }
  applyTextStyle($("#input"), textStyle);
}
async function setStyle(patch) {
  textStyle = { ...textStyle, ...patch };
  showStyle();
  try { const s = await yc.app("settings", { textStyle }); textStyle = s.textStyle; } catch (e) { $("#tool-msg").textContent = errText(e); }
}
for (const k of ["bold", "italic", "underline"]) $(`#fmt-${k}`).addEventListener("click", () => setStyle({ [k]: !textStyle[k] }));
$("#fmt-color").addEventListener("change", () => setStyle({ color: $("#fmt-color").value }));
$("#fmt-font").addEventListener("change", () => setStyle({ font: $("#fmt-font").value }));
$("#fmt-size").addEventListener("change", () => setStyle({ size: Number($("#fmt-size").value) }));
$("#btn-format").addEventListener("click", () => {
  const open = $("#formatbar").classList.contains("hidden");
  $("#formatbar").classList.toggle("hidden", !open);
  $("#btn-format").setAttribute("aria-expanded", String(open));
  $("#btn-format").classList.toggle("on", open);
});
showStyle();

// ------------------------------------------------------------ Gửi
async function send() {
  const text = $("#input").value;
  if (!text.trim()) return;
  try { await yc.call("sendMessage", peer, text, cleanStyle(textStyle)); $("#input").value = ""; $("#tool-msg").textContent = ""; }
  catch (e) { $("#tool-msg").textContent = errText(e); }
}
$("#compose").addEventListener("submit", (e) => { e.preventDefault(); send(); });
$("#input").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } });

// ------------------------------------------------------------ Ảnh: chọn tệp, dán, kéo thả
async function sendImageFile(file) {
  if (!file?.type?.startsWith("image/")) { $("#tool-msg").textContent = "Chỉ gửi được tệp ảnh."; return; }
  $("#tool-msg").textContent = "Đang xử lý ảnh…";
  try {
    const { bytes } = await makeChatImage(file);
    await yc.call("sendImage", peer, bytes);
    $("#tool-msg").textContent = "";
  } catch (e) { $("#tool-msg").textContent = errText(e); }
}
$("#btn-image").addEventListener("click", () => $("#image-file").click());
$("#image-file").addEventListener("change", () => { const f = $("#image-file").files?.[0]; $("#image-file").value = ""; if (f) sendImageFile(f); });
$("#input").addEventListener("paste", (e) => {
  const item = [...(e.clipboardData?.items ?? [])].find((i) => i.kind === "file" && i.type.startsWith("image/"));
  if (item) { e.preventDefault(); sendImageFile(item.getAsFile()); }
});
document.addEventListener("dragover", (e) => { e.preventDefault(); });
document.addEventListener("drop", (e) => {
  e.preventDefault();
  const f = [...(e.dataTransfer?.files ?? [])].find((x) => x.type.startsWith("image/"));
  if (f) sendImageFile(f);
});
$("#lightbox").addEventListener("click", () => $("#lightbox").classList.add("hidden"));

// ------------------------------------------------------------ Smiley
buildPicker($("#picker"), (code) => {
  const i = $("#input"), pos = i.selectionStart ?? i.value.length;
  i.value = i.value.slice(0, pos) + code + " " + i.value.slice(i.selectionEnd ?? pos);
  togglePicker(false); i.focus();
});
function togglePicker(open = $("#picker").classList.contains("hidden")) {
  $("#picker").classList.toggle("hidden", !open);
  $("#btn-smiley").setAttribute("aria-expanded", String(open));
  if (open) $("#picker button")?.focus();
}
$("#btn-smiley").addEventListener("click", () => togglePicker());
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { togglePicker(false); $("#lightbox").classList.add("hidden"); }
});

// ------------------------------------------------------------ Buzz
$("#btn-buzz").addEventListener("click", async () => {
  $("#btn-buzz").disabled = true;
  try {
    const r = await yc.call("buzz", peer);
    if (r.ok) sysline(`Bạn đã gửi BUZZ!!! tới ${contact?.nick}.`, "buzzline");
    else $("#tool-msg").textContent = r.code === "RECIPIENT_UNAVAILABLE" ? `${contact?.nick} hiện không thể nhận Buzz.`
      : r.code === "RATE_LIMITED" ? `Chờ ${r.retryAfterSec ?? 10} giây rồi Buzz tiếp nhé.` : r.message;
  } catch (e) { $("#tool-msg").textContent = errText(e); }
  finally { setTimeout(() => ($("#btn-buzz").disabled = false), 1000); }
});

// ------------------------------------------------------------ Cuộc gọi
const call = createCall({ peer, contact: () => contact, sysline, iceServers: st.iceServers ?? [] });

yc.on((name, p) => {
  if (name === "message" || name === "message-status") { if (p.peer === peer) { upsert(p); if (p.dir === "in") markRead(); } }
  else if (name === "contacts") { lastView = p; yc.call("contactById", peer).then((c) => { contact = c; header(); }); }
  else if (name === "buzz-received" && p.fromUserId === peer) {
    sysline(`${contact?.nick ?? "Bạn"}: BUZZ!!!`, "buzzline");
    if (p.sound) playBuzz();
    if (p.effect?.flash) { document.body.classList.remove("flash"); void document.body.offsetWidth; document.body.classList.add("flash"); }
  }
  else if (name === "messages-expired") loadHistory();
  else if (name === "settings") { textStyle = p.textStyle ?? textStyle; showStyle(); }
  else if (name === "me") st.me = p;
  else if (name === "call-signal" && (p.from === peer)) {
    if (p.kind === "invite") yc.app("takeCall", peer).catch(() => {}); // đã nhận trực tiếp → bỏ bản đang chờ
    call.onSignal(p);
  }
});

lastView = await yc.call("contactsView");
header();
await loadHistory();
markRead();
// Cửa sổ được bật lên do nhận Buzz (main đã rung cửa sổ): hiện dòng BUZZ!!!, âm thanh, nhấp nháy nếu giảm chuyển động.
if (params.get("buzz") === "1") {
  sysline(`${contact?.nick ?? "Bạn"}: BUZZ!!!`, "buzzline");
  if (params.get("sound") === "1") playBuzz();
  if (params.get("flash") === "1") document.body.classList.add("flash");
}
// Cửa sổ được bật lên do có cuộc gọi đến (lời mời tới trước khi trang sẵn sàng).
const pending = await yc.app("takeCall", peer).catch(() => null);
if (pending) call.onSignal(pending);
$("#input").focus();
