// Cuộc gọi video/thoại 1-1 bằng WebRTC (ngang hàng). Tín hiệu (SDP/ICE) đi qua server bằng yc.call("callSignal"):
// server chỉ chuyển tiếp giữa hai người bạn, không lưu. Âm thanh/hình ảnh đi thẳng giữa hai máy (mã hóa DTLS-SRTP).
import { yc, $, errText, startRing, setAvatarSrc } from "./common.js";

const RING_TIMEOUT_MS = 45_000;

/**
 * @param {{ peer: string, contact: () => any, sysline: (text: string, cls?: string) => void, iceServers: RTCIceServer[] }} o
 */
export function createCall({ peer, contact, sysline, iceServers }) {
  let call = null; // {id, role: "caller"|"callee", video, state, pc, local, remote, pendingIce: [], offer, timer, ringStop, startedAt}
  const ui = {
    panel: $("#callpanel"), status: $("#call-status"), timer: $("#call-timer"),
    incoming: $("#call-incoming"), active: $("#call-active"),
    remote: $("#remote-video"), local: $("#local-video"), avatar: $("#call-avatar"),
    mic: $("#btn-call-mic"), cam: $("#btn-call-cam"),
  };
  let tick = null;
  let available = false; // bạn đang Online/Bận/Vắng mặt (không Offline, không Ẩn)
  const nick = () => contact()?.nick ?? "Bạn";
  const btns = [$("#btn-video-call"), $("#btn-voice-call")];
  const TITLES = ["Gọi video", "Gọi thoại"];

  function render() {
    const c = call;
    ui.panel.classList.toggle("hidden", !c);
    btns.forEach((b, i) => {
      b.disabled = !!c || !available;
      b.setAttribute("aria-disabled", String(b.disabled));
      b.title = !available && !c ? `${TITLES[i]} — chỉ gọi được khi ${nick()} đang online` : TITLES[i];
    });
    if (!c) { clearInterval(tick); tick = null; ui.timer.textContent = ""; return; }
    const labels = {
      calling: `Đang gọi ${c.video ? "video" : "thoại"} cho ${nick()}…`,
      ringing: `${nick()} đang gọi ${c.video ? "video" : "thoại"} cho bạn`,
      connecting: "Đang kết nối…",
      connected: `Đang ${c.video ? "gọi video" : "gọi thoại"} với ${nick()}`,
    };
    ui.status.textContent = labels[c.state] ?? "";
    ui.incoming.classList.toggle("hidden", c.state !== "ringing");
    ui.active.classList.toggle("hidden", c.state === "ringing");
    ui.cam.classList.toggle("hidden", !c.local?.getVideoTracks().length);
    const showVideo = c.video && c.state !== "ringing";
    ui.remote.classList.toggle("hidden", !showVideo);
    ui.local.classList.toggle("hidden", !showVideo || !c.local?.getVideoTracks().length);
    ui.avatar.classList.toggle("hidden", showVideo);
    setAvatarSrc(ui.avatar, peer, contact()?.avatarVersion);
    if (c.state === "connected" && !tick) {
      c.startedAt = Date.now();
      tick = setInterval(() => {
        const s = Math.floor((Date.now() - c.startedAt) / 1000);
        ui.timer.textContent = `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
      }, 500);
    }
  }

  /** Camera + micro; không có camera → chỉ micro; không có gì → vẫn nghe/xem được bên kia. */
  async function getMedia(video) {
    const tries = video ? [{ video: { width: { ideal: 640 }, height: { ideal: 480 } }, audio: true }, { audio: true }] : [{ audio: true }];
    for (const c of tries) {
      try { return await navigator.mediaDevices.getUserMedia(c); } catch { /* thử cách tiếp theo */ }
    }
    sysline("Không mở được camera/micro — bạn vẫn xem và nghe được bên kia.", "sysline");
    return null;
  }

  function newPeerConnection(c) {
    const pc = new RTCPeerConnection({ iceServers });
    pc.onicecandidate = (e) => {
      if (e.candidate && call === c) yc.call("callSignal", peer, c.id, "ice", { candidate: e.candidate.toJSON() }).catch(() => {});
    };
    pc.ontrack = (e) => {
      if (!c.remote) { c.remote = new MediaStream(); ui.remote.srcObject = c.remote; }
      c.remote.addTrack(e.track);
      ui.remote.play().catch(() => {});
    };
    pc.onconnectionstatechange = () => {
      if (call !== c) return;
      if (pc.connectionState === "connected") { c.state = "connected"; render(); yc.app("callState", peer, c.id).catch(() => {}); }
      else if (pc.connectionState === "failed") hangup("Không kết nối được tới máy bên kia (mạng có thể chặn kết nối trực tiếp).");
    };
    // Bên nào không gửi hình/tiếng vẫn nhận được của bên kia.
    const kinds = c.video ? ["audio", "video"] : ["audio"];
    for (const k of kinds) {
      const track = c.local?.getTracks().find((t) => t.kind === k);
      if (track) pc.addTrack(track, c.local); else pc.addTransceiver(k, { direction: "recvonly" });
    }
    return pc;
  }
  async function flushIce(c) {
    for (const cand of c.pendingIce.splice(0)) await c.pc.addIceCandidate(cand).catch(() => {});
  }

  function cleanup() {
    const c = call;
    if (!c) return;
    call = null;
    clearTimeout(c.timer); c.ringStop?.();
    for (const t of c.local?.getTracks() ?? []) t.stop();
    try { c.pc?.close(); } catch { /* */ }
    ui.remote.srcObject = null; ui.local.srcObject = null;
    yc.app("callState", peer, null).catch(() => {});
    render();
  }
  function hangup(message, signal = "end") {
    const c = call;
    if (!c) return;
    if (signal) yc.call("callSignal", peer, c.id, signal).catch(() => {});
    const dur = c.startedAt ? ` (${ui.timer.textContent})` : "";
    sysline(message ?? `Cuộc gọi đã kết thúc${dur}.`, "callline");
    cleanup();
  }

  // ---------------------------------------------------------------- Gọi đi
  async function start(video) {
    if (call || !available) return;
    const c = { id: crypto.randomUUID(), role: "caller", video, state: "calling", pendingIce: [] };
    call = c;
    render();
    try {
      await yc.app("callState", peer, c.id); // main chỉ cấp quyền camera/micro khi đang có cuộc gọi
      yc.app("growForCall", peer).catch(() => {});
      c.local = await getMedia(video);
      if (call !== c) { for (const t of c.local?.getTracks() ?? []) t.stop(); return; }
      ui.local.srcObject = c.local;
      c.pc = newPeerConnection(c);
      const offer = await c.pc.createOffer();
      await c.pc.setLocalDescription(offer);
      await yc.call("callSignal", peer, c.id, "invite", { sdp: offer.sdp, video });
      c.ringStop = startRing({ outgoing: true });
      c.timer = setTimeout(() => { if (call === c && c.state === "calling") hangup(`${nick()} không trả lời.`, "cancel"); }, RING_TIMEOUT_MS);
      render();
    } catch (e) {
      if (call === c) { sysline(`Không gọi được: ${errText(e)}`, "callline"); cleanup(); }
    }
  }

  // ---------------------------------------------------------------- Gọi đến
  function incoming(sig) {
    if (call) {
      if (call.id !== sig.callId) yc.call("callSignal", peer, sig.callId, "busy").catch(() => {});
      return;
    }
    if (typeof sig.data?.sdp !== "string") return;
    const c = { id: sig.callId, role: "callee", video: sig.data.video !== false, state: "ringing", pendingIce: [], offer: sig.data.sdp };
    call = c;
    c.ringStop = startRing();
    c.timer = setTimeout(() => { if (call === c && c.state === "ringing") { sysline(`Cuộc gọi nhỡ từ ${nick()}.`, "callline"); cleanup(); } }, RING_TIMEOUT_MS);
    render();
    $("#btn-call-accept").focus({ preventScroll: true });
  }
  async function accept() {
    const c = call;
    if (!c || c.state !== "ringing") return;
    c.ringStop?.(); clearTimeout(c.timer);
    c.state = "connecting"; render();
    try {
      await yc.app("callState", peer, c.id);
      yc.app("growForCall", peer).catch(() => {});
      c.local = await getMedia(c.video);
      if (call !== c) { for (const t of c.local?.getTracks() ?? []) t.stop(); return; }
      ui.local.srcObject = c.local;
      c.pc = newPeerConnection(c);
      await c.pc.setRemoteDescription({ type: "offer", sdp: c.offer });
      const answer = await c.pc.createAnswer();
      await c.pc.setLocalDescription(answer);
      await yc.call("callSignal", peer, c.id, "accept", { sdp: answer.sdp });
      await flushIce(c);
      render();
    } catch (e) {
      if (call === c) hangup(`Không nhận được cuộc gọi: ${errText(e)}`);
    }
  }
  function decline() {
    if (call?.state !== "ringing") return;
    hangup(`Bạn đã từ chối cuộc gọi của ${nick()}.`, "decline");
  }

  // ---------------------------------------------------------------- Tín hiệu từ bên kia
  async function onSignal(sig) {
    if (sig.kind === "invite") return incoming(sig);
    const c = call;
    if (!c || c.id !== sig.callId) return;
    switch (sig.kind) {
      case "accept":
        if (c.role !== "caller" || typeof sig.data?.sdp !== "string") return;
        c.ringStop?.(); clearTimeout(c.timer);
        c.state = "connecting"; render();
        await c.pc.setRemoteDescription({ type: "answer", sdp: sig.data.sdp }).catch(() => hangup("Không kết nối được."));
        await flushIce(c);
        break;
      case "ice": {
        const cand = sig.data?.candidate;
        if (!cand || typeof cand !== "object") return;
        if (c.pc?.remoteDescription) await c.pc.addIceCandidate(cand).catch(() => {});
        else if (c.pendingIce.length < 100) c.pendingIce.push(cand);
        break;
      }
      case "decline": hangup(`${nick()} đã từ chối cuộc gọi.`, null); break;
      case "busy": hangup(`${nick()} đang bận cuộc gọi khác.`, null); break;
      case "cancel": hangup(c.state === "ringing" ? `Cuộc gọi nhỡ từ ${nick()}.` : "Cuộc gọi đã hủy.", null); break;
      case "end": hangup(undefined, null); break;
      case "handled-elsewhere": if (c.state === "ringing") { sysline("Cuộc gọi đã được xử lý trên máy khác.", "callline"); cleanup(); } break;
    }
  }

  // ---------------------------------------------------------------- Nút
  $("#btn-video-call").addEventListener("click", () => start(true));
  $("#btn-voice-call").addEventListener("click", () => start(false));
  $("#btn-call-accept").addEventListener("click", accept);
  $("#btn-call-decline").addEventListener("click", decline);
  $("#btn-call-hangup").addEventListener("click", () => {
    if (call?.role === "caller" && call.state === "calling") hangup("Bạn đã hủy cuộc gọi.", "cancel");
    else hangup();
  });
  const toggleTrack = (kind, btn, on, off) => {
    const tracks = call?.local?.getTracks().filter((t) => t.kind === kind) ?? [];
    if (!tracks.length) return;
    const enabled = !tracks[0].enabled;
    for (const t of tracks) t.enabled = enabled;
    btn.setAttribute("aria-pressed", String(!enabled));
    btn.textContent = enabled ? off : on;
  };
  ui.mic.addEventListener("click", () => toggleTrack("audio", ui.mic, "Bật micro", "Tắt micro"));
  ui.cam.addEventListener("click", () => toggleTrack("video", ui.cam, "Bật camera", "Tắt camera"));
  window.addEventListener("beforeunload", () => { if (call) yc.call("callSignal", peer, call.id, call.state === "ringing" ? "decline" : "end").catch(() => {}); });

  /** Bạn Offline/Ẩn → làm mờ và khóa nút gọi; cuộc gọi đang diễn ra không bị ngắt. */
  function setAvailable(ok) { available = !!ok; render(); }
  render();

  return { onSignal, start, setAvailable, active: () => !!call, state: () => call?.state ?? null };
}
