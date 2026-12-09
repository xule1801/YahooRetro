// Chạy đầu tiên trong mỗi màn hình (iframe) của bản di động — thay preload.cjs + IPC của bản Windows.
// Tạo window.yc {call, app, on} nối về vỏ ứng dụng (shell.js) ở trang cha, và điều chỉnh vài hành vi cho điện thoại.
(function () {
  "use strict";
  var parentBridge = null;
  try { parentBridge = window.parent !== window ? window.parent.__ycBridge : null; } catch (e) { /* khác nguồn */ }
  if (!parentBridge) { document.documentElement.textContent = "Màn hình này chỉ chạy bên trong ứng dụng Zahu!Messenger."; return; }
  var b = parentBridge.attach(window);
  window.yc = Object.freeze({ call: b.call, app: b.app, on: b.on });

  // Màn hình đang được xem hay chạy ngầm (vỏ báo bằng sự kiện visibilitychange/focus): giao diện dùng
  // document.visibilityState + document.hasFocus() để quyết định "đã xem" tin nhắn.
  Object.defineProperty(document, "visibilityState", { configurable: true, get: function () { return b.viewing() ? "visible" : "hidden"; } });
  Object.defineProperty(document, "hidden", { configurable: true, get: function () { return !b.viewing(); } });
  document.hasFocus = function () { return b.viewing(); };

  // Menu "Thoát" của màn hình đăng nhập.
  window.close = function () { b.quit(); };

  // Camera/micro chỉ được mở khi màn hình chat này đang có cuộc gọi (giống setPermissionRequestHandler của bản Windows).
  var md = navigator.mediaDevices;
  if (md && md.getUserMedia) {
    var gum = md.getUserMedia.bind(md);
    md.getUserMedia = function (constraints) {
      if (!b.mayUseMedia()) return Promise.reject(new DOMException("Chỉ dùng camera/micro khi đang gọi", "NotAllowedError"));
      return gum(constraints);
    };
  }

  // Điện thoại không có nhấp đúp: chạm một lần vào dòng bạn bè để mở chat (nút ⋯ vẫn mở tùy chọn).
  document.addEventListener("click", function (e) {
    var t = e.target;
    var row = t && t.closest ? t.closest(".contact") : null;
    if (!row || t.closest("button, a, input, select, textarea")) return;
    var id = row.getAttribute("data-user");
    if (id) b.app("openChat", id).catch(function () {});
  });

  document.addEventListener("DOMContentLoaded", function () {
    document.documentElement.classList.add("mobile");
    var input = document.getElementById("input");
    if (input) input.setAttribute("placeholder", "Nhập tin nhắn…");
  });
})();
