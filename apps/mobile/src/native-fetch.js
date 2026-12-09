// fetch() tối giản chạy qua HTTP gốc của hệ điều hành (CapacitorHttp) — không bị CORS chặn.
// Chỉ phục vụ ChatCore.api(): cần method/headers/body (JSON) và trả về {ok, status, text()}.
// Chỉ chấp nhận https:// (hoặc http tới máy local khi phát triển), giống assertSecureEndpoint của lõi.

/** Chuẩn hóa tham số fetch → tham số CapacitorHttp.request. Tách riêng để test được trong Node. */
export function toNativeRequest(url, init = {}) {
  const u = new URL(url);
  const local = ["127.0.0.1", "localhost", "[::1]", "10.0.2.2"].includes(u.hostname);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) throw new TypeError(`Từ chối kết nối không mã hóa tới ${u.host}`);
  const headers = { ...(init.headers ?? {}) };
  const req = { url: u.toString(), method: (init.method ?? "GET").toUpperCase(), headers, responseType: "text", connectTimeout: 20_000, readTimeout: 60_000 };
  if (init.body !== undefined && init.body !== null) {
    // Lõi luôn gửi JSON (content-type: application/json). CapacitorHttp tự mã hóa lại đối tượng thành JSON.
    req.data = typeof init.body === "string" ? JSON.parse(init.body) : init.body;
  } else if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) {
    // HTTP gốc của Android tự gắn "Content-Type: application/x-www-form-urlencoded" cho POST/DELETE không body →
    // API (Fastify) trả 400 "Yêu cầu không hợp lệ" (vd. POST /v1/realtime/session sau đăng nhập → không kết nối được).
    // Luôn gửi JSON rỗng {} kèm content-type JSON: API chấp nhận và bỏ qua body ở các route không cần body.
    for (const k of Object.keys(headers)) if (k.toLowerCase() === "content-type") delete headers[k];
    headers["content-type"] = "application/json";
    req.data = {};
  }
  return req;
}

/** Kết quả CapacitorHttp → đối tượng giống Response mà ChatCore dùng. */
export function fromNativeResponse(r) {
  const status = Number(r?.status ?? 0);
  const body = r?.data == null ? "" : typeof r.data === "string" ? r.data : JSON.stringify(r.data);
  return { ok: status >= 200 && status < 300, status, headers: r?.headers ?? {}, text: async () => body, json: async () => (body ? JSON.parse(body) : undefined) };
}

export function nativeFetch(CapacitorHttp) {
  return async (url, init) => fromNativeResponse(await CapacitorHttp.request(toNativeRequest(url, init)));
}
