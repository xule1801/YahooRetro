import { Defaults } from "@yc/contracts";

const num = (name: string, def: number) => {
  const v = process.env[name];
  return v === undefined || v === "" ? def : Number(v);
};
const req = (name: string) => {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env ${name}`);
  return v;
};

export type Config = ReturnType<typeof loadConfig>;

export function loadConfig() {
  const otpSecret = req("YC_OTP_SECRET");
  return {
    port: num("YC_API_PORT", 8090),
    host: process.env.YC_API_HOST ?? "127.0.0.1",
    // Supabase Postgres. Trên Vercel dùng chuỗi "Transaction pooler" (cổng 6543). Local: supabase start → cổng 54322.
    databaseUrl: req("YC_DATABASE_URL"),
    // PEM chứng chỉ CA của Supabase (Dashboard → Database → SSL). Có thì kiểm tra chứng chỉ đầy đủ.
    databaseCaCert: process.env.YC_DATABASE_CA_CERT?.replace(/\\n/g, "\n"),
    dbPoolMax: num("YC_DB_POOL_MAX", 5),
    supabase: {
      url: req("YC_SUPABASE_URL").replace(/\/$/, ""),
      publishableKey: req("YC_SUPABASE_PUBLISHABLE_KEY"), // khóa công khai (anon/publishable) — client dùng cho Realtime/RPC
      secretKey: req("YC_SUPABASE_SECRET_KEY"),           // khóa bí mật (service_role/secret) — CHỈ ở server
      // Email nội bộ của tài khoản Supabase Auth ẩn sau mỗi user (không bao giờ gửi thư tới đây).
      authEmailDomain: process.env.YC_SUPABASE_AUTH_EMAIL_DOMAIN ?? "users.zahu.invalid",
    },
    otpSecret,
    smtp: {
      host: process.env.YC_SMTP_HOST ?? "127.0.0.1", port: num("YC_SMTP_PORT", 54325),
      user: process.env.YC_SMTP_USER, pass: process.env.YC_SMTP_PASS,
      from: process.env.YC_SMTP_FROM ?? "Zahu!Messenger <no-reply@localhost>", secure: process.env.YC_SMTP_SECURE === "1",
    },
    smsProvider: process.env.YC_SMS_PROVIDER ?? "fake",
    inviteDefaultDays: num("YC_INVITE_DEFAULT_DAYS", Defaults.INVITE_DEFAULT_DAYS),
    inviteDefaultMaxUses: num("YC_INVITE_DEFAULT_MAX_USES", Defaults.INVITE_DEFAULT_MAX_USES),
    nickHoldDays: num("YC_NICK_HOLD_DAYS", Defaults.NICK_HOLD_DAYS),
    buzzTtlSec: num("YC_BUZZ_TTL_SEC", Defaults.BUZZ_TTL_SEC),
    buzzPairIntervalSec: num("YC_BUZZ_PAIR_INTERVAL_SEC", Defaults.BUZZ_PAIR_INTERVAL_SEC),
    otpTtlMin: num("YC_OTP_TTL_MIN", Defaults.OTP_TTL_MIN),
    otpMaxAttempts: num("YC_OTP_MAX_ATTEMPTS", Defaults.OTP_MAX_ATTEMPTS),
    otpSendPerHour: num("YC_OTP_SEND_PER_HOUR", Defaults.OTP_SEND_PER_HOUR),
    loginMaxFails: num("YC_LOGIN_MAX_FAILS_PER_15MIN", Defaults.LOGIN_MAX_FAILS_PER_15MIN),
    loginMaxFailsPerIp: num("YC_LOGIN_MAX_FAILS_PER_IP_15MIN", 30),
    sessionTtlDays: num("YC_SESSION_TTL_DAYS", Defaults.SESSION_TTL_DAYS),
    backupDir: process.env.YC_BACKUP_DIR ?? "../../backups",
    backupKey: process.env.YC_BACKUP_KEY, // 32 byte hex; bắt buộc khi chạy backup
    backupRetentionDays: num("YC_BACKUP_RETENTION_DAYS", Defaults.BACKUP_RETENTION_DAYS),
  };
}
