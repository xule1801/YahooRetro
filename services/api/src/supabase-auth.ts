// Supabase Auth chỉ dùng làm "thẻ ra vào" Realtime/RPC. Tài khoản, mật khẩu, mã mời, OTP… vẫn do API quản lý.
// Mỗi user của app có một user Supabase Auth ẩn cùng id (tạo khi cần), email nội bộ không gửi thư.
// API tạo phiên cho user đó bằng admin API (generate_link → verify), không có mật khẩu Supabase nào tồn tại.
import type { Config } from "./config.ts";

export interface SbSession { accessToken: string; refreshToken: string; expiresAt: number; sbSessionId: string }
export interface SupabaseAuth {
  /** Tạo một phiên Supabase mới cho userId (tạo user Auth nếu chưa có). */
  createSession(userId: string): Promise<SbSession>;
  /** Thu hồi mọi refresh token của user (đổi mật khẩu, khôi phục, khóa tài khoản). */
  signOutAll(userId: string): Promise<void>;
}

class SbAuthError extends Error {}

export function createSupabaseAuth(config: Config["supabase"], fetchImpl: typeof fetch = fetch): SupabaseAuth {
  const base = config.url + "/auth/v1";
  const pub = { apikey: config.publishableKey, "content-type": "application/json" };
  const email = (userId: string) => `${userId}@${config.authEmailDomain}`;

  async function call(path: string, headers: Record<string, string>, body?: unknown) {
    const res = await fetchImpl(base + path, { method: "POST", headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let data: any;
    try { data = text ? JSON.parse(text) : {}; } catch { data = {}; }
    return { status: res.status, data };
  }
  // Khóa bí mật kiểu mới (sb_secret_…) không phải JWT: chỉ gửi qua header apikey.
  const adminHeaders: Record<string, string> = config.secretKey.startsWith("sb_secret_")
    ? { apikey: config.secretKey, "content-type": "application/json" }
    : { apikey: config.secretKey, authorization: `Bearer ${config.secretKey}`, "content-type": "application/json" };

  async function ensureUser(userId: string) {
    const r = await call("/admin/users", adminHeaders, { id: userId, email: email(userId), email_confirm: true });
    if (r.status === 200 || r.status === 201) return;
    if (r.status === 422 && (r.data.error_code === "email_exists" || r.data.error_code === "user_already_exists")) return;
    throw new SbAuthError(`Supabase Auth tạo user lỗi ${r.status} ${r.data.error_code ?? ""}`);
  }
  async function mint(userId: string): Promise<SbSession> {
    const g = await call("/admin/generate_link", adminHeaders, { type: "magiclink", email: email(userId) });
    const tokenHash = g.data.hashed_token ?? g.data.properties?.hashed_token;
    if (g.status !== 200 || !tokenHash) throw new SbAuthError(`Supabase Auth generate_link lỗi ${g.status} ${g.data.error_code ?? ""}`);
    if (g.data.id && g.data.id !== userId) throw new SbAuthError("Supabase Auth: id user không khớp");
    const v = await call("/verify", pub, { type: "magiclink", token_hash: tokenHash });
    if (v.status !== 200 || !v.data.access_token) throw new SbAuthError(`Supabase Auth verify lỗi ${v.status} ${v.data.error_code ?? ""}`);
    const claims = JSON.parse(Buffer.from(String(v.data.access_token).split(".")[1], "base64url").toString());
    if (claims.sub !== userId || !claims.session_id) throw new SbAuthError("Supabase Auth: JWT không hợp lệ");
    return { accessToken: v.data.access_token, refreshToken: v.data.refresh_token, expiresAt: v.data.expires_at, sbSessionId: claims.session_id };
  }

  return {
    async createSession(userId) {
      await ensureUser(userId); // idempotent: đã có thì bỏ qua
      return mint(userId);
    },
    async signOutAll(userId) {
      // Thu hồi toàn bộ refresh token: mở một phiên tạm rồi đăng xuất scope=global.
      const s = await mint(userId).catch(() => null);
      if (!s) return; // chưa từng có user Auth → không có gì để thu hồi
      const r = await fetchImpl(`${base}/logout?scope=global`, { method: "POST", headers: { apikey: config.publishableKey, authorization: `Bearer ${s.accessToken}` } });
      if (r.status !== 204 && r.status !== 200) throw new SbAuthError(`Supabase Auth logout lỗi ${r.status}`);
    },
  };
}
