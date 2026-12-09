import { yc, $, errText, applySettings } from "./common.js";

const params = new URLSearchParams(location.search);
const st = await applySettings();
$("#li-remember-id").checked = st.settings.rememberId !== false;
$("#li-remember").checked = st.settings.rememberMe !== false;
$("#li-invisible").checked = !!st.settings.signInInvisible;
$("#li-id").value = $("#li-remember-id").checked ? st.settings.lastIdentifier ?? "" : "";
if (params.get("message")) $("#li-err").textContent = params.get("message");
($("#li-id").value ? $("#li-pw") : $("#li-id")).focus();

// ---- chuyển màn hình: đăng nhập / đăng ký / quên mật khẩu ----
const PANES = ["login", "register", "recover"];
function go(name) {
  for (const p of PANES) $(`#pane-${p}`).classList.toggle("hidden", p !== name);
  $("#tab-recover").classList.toggle("hidden", name !== "login");
  closeMenus();
  const first = { login: "#li-id", register: "#rg-code", recover: "#rc-addr" }[name];
  $(first)?.focus();
}
$("#tab-register").addEventListener("click", () => go("register"));
$("#tab-recover").addEventListener("click", () => go("recover"));
for (const b of document.querySelectorAll(".go-login")) b.addEventListener("click", () => go("login"));

// ---- thanh menu ----
const menus = [...document.querySelectorAll(".menu")];
function closeMenus(except) {
  for (const m of menus) {
    if (m === except) continue;
    m.querySelector(".menu-list").classList.add("hidden");
    m.querySelector(".menu-btn").setAttribute("aria-expanded", "false");
  }
}
const anyOpen = () => menus.some((m) => !m.querySelector(".menu-list").classList.contains("hidden"));
function toggleMenu(m, open = m.querySelector(".menu-list").classList.contains("hidden")) {
  closeMenus(m);
  m.querySelector(".menu-list").classList.toggle("hidden", !open);
  m.querySelector(".menu-btn").setAttribute("aria-expanded", String(open));
  if (open) m.querySelector("[role=menuitem]")?.focus();
}
for (const m of menus) {
  const btn = m.querySelector(".menu-btn");
  btn.addEventListener("click", (e) => { e.stopPropagation(); toggleMenu(m); });
  btn.addEventListener("mouseenter", () => { if (anyOpen()) toggleMenu(m, true); });
}
document.addEventListener("click", (e) => { if (!e.target.closest(".menu")) closeMenus(); });
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (!$("#about").classList.contains("hidden")) { $("#about").classList.add("hidden"); return; }
  const open = menus.find((m) => !m.querySelector(".menu-list").classList.contains("hidden"));
  if (open) { closeMenus(); open.querySelector(".menu-btn").focus(); }
});
for (const it of document.querySelectorAll("[data-go]")) it.addEventListener("click", () => go(it.dataset.go));
$("#mi-quit").addEventListener("click", () => window.close());
$("#mi-about").addEventListener("click", () => { closeMenus(); $("#about").classList.remove("hidden"); $("#about-close").focus(); });
$("#about-close").addEventListener("click", () => $("#about").classList.add("hidden"));

// ---- tùy chọn đăng nhập: lưu ngay khi đổi ----
const saveOptions = () => yc.app("settings", {
  rememberId: $("#li-remember-id").checked, rememberMe: $("#li-remember").checked, signInInvisible: $("#li-invisible").checked,
});
for (const id of ["#li-remember-id", "#li-remember", "#li-invisible"]) $(id).addEventListener("change", () => saveOptions().catch(() => {}));

const busy = async (form, fn, errEl) => {
  const btns = form.querySelectorAll("button");
  btns.forEach((b) => (b.disabled = true));
  errEl.textContent = "";
  try { await fn(); } catch (e) { errEl.textContent = errText(e); } finally { btns.forEach((b) => (b.disabled = false)); }
};

// ---- đăng nhập ----
$("#pane-login").addEventListener("submit", (ev) => {
  ev.preventDefault();
  busy(ev.target, async () => {
    await saveOptions();
    await yc.app("login", $("#li-id").value.trim(), $("#li-pw").value);
  }, $("#li-err"));
});

// ---- đăng ký ----
let reg = {};
for (const r of document.querySelectorAll('input[name="rg-ch"]')) {
  r.addEventListener("change", () => {
    const phone = r.value === "phone" && r.checked;
    $("#rg-addr-label").textContent = phone ? "Số điện thoại:" : "Email:";
    $("#rg-addr").type = phone ? "tel" : "email";
  });
}
const show = (id) => ["#rg-step1", "#rg-step2", "#rg-step3"].forEach((s) => $(s).classList.toggle("hidden", s !== id));
$("#rg-step1").addEventListener("submit", (ev) => {
  ev.preventDefault();
  busy(ev.target, async () => {
    const channel = document.querySelector('input[name="rg-ch"]:checked').value;
    const r = await yc.call("registerStart", $("#rg-code").value.trim(), channel, $("#rg-addr").value.trim());
    reg = { registrationId: r.registrationId };
    $("#rg-sent").textContent = `Đã gửi mã tới ${$("#rg-addr").value.trim()}. Mã hết hạn sau 10 phút.`;
    show("#rg-step2"); $("#rg-otp").focus();
  }, $("#rg-err"));
});
$("#rg-back").addEventListener("click", () => show("#rg-step1"));
$("#rg-step2").addEventListener("submit", (ev) => {
  ev.preventDefault();
  busy(ev.target, async () => {
    const r = await yc.call("registerVerify", reg.registrationId, $("#rg-otp").value.trim());
    reg.verificationToken = r.verificationToken;
    show("#rg-step3"); $("#rg-nick").focus();
  }, $("#rg-err"));
});
$("#rg-step3").addEventListener("submit", (ev) => {
  ev.preventDefault();
  busy(ev.target, async () => {
    if ($("#rg-pw").value !== $("#rg-pw2").value) throw new Error("Hai mật khẩu không khớp");
    await yc.app("registerComplete", reg.verificationToken, $("#rg-pw").value, $("#rg-nick").value.trim());
  }, $("#rg-err"));
});

// ---- khôi phục ----
let rec = {};
$("#rc-step1").addEventListener("submit", (ev) => {
  ev.preventDefault();
  busy(ev.target, async () => {
    rec = await yc.call("recoveryStart", $("#rc-addr").value.trim());
    $("#rc-step1").classList.add("hidden"); $("#rc-step2").classList.remove("hidden"); $("#rc-otp").focus();
  }, $("#rc-err"));
});
$("#rc-step2").addEventListener("submit", (ev) => {
  ev.preventDefault();
  busy(ev.target, async () => {
    await yc.call("recoveryComplete", rec.recoveryId, $("#rc-otp").value.trim(), $("#rc-pw").value);
    $("#rc-step2").classList.add("hidden"); $("#rc-step1").classList.remove("hidden");
    go("login");
    $("#li-err").textContent = "Đã đặt lại mật khẩu. Mọi phiên cũ đã bị đăng xuất. Hãy đăng nhập lại.";
  }, $("#rc-err"));
});
