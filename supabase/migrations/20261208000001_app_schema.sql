-- Schema app — Zahu!Messenger trên Supabase. Chuyển từ services/api/src/migrations/001_init.sql (bỏ xmpp_outbox của Prosody).
-- Mọi mốc thời gian nghiệp vụ là timestamptz (UTC). Schema app KHÔNG được PostgREST công khai; client chỉ gọi các hàm RPC ở public (xem migration sau).
CREATE SCHEMA IF NOT EXISTS app;
REVOKE ALL ON SCHEMA app FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA app REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

CREATE TABLE app.users (
  id uuid PRIMARY KEY,
  nick text NOT NULL,
  email text UNIQUE,
  phone text UNIQUE,
  password_hash text NOT NULL,
  disabled_at timestamptz,
  created_at timestamptz NOT NULL,
  password_changed_at timestamptz NOT NULL,
  CHECK (email IS NOT NULL OR phone IS NOT NULL)
);

-- Một nick (chữ thường) chỉ có một dòng: đang dùng (active) hoặc đang giữ (held) tới released_at.
-- Khóa chính bảo đảm hai giao dịch đồng thời không thể cùng nhận một nick.
CREATE TABLE app.nick_claims (
  nick_lower text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES app.users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('active','held')),
  released_at timestamptz,
  CHECK ((kind = 'held') = (released_at IS NOT NULL))
);
CREATE UNIQUE INDEX nick_claims_one_active ON app.nick_claims(user_id) WHERE kind = 'active';

CREATE TABLE app.invites (
  id uuid PRIMARY KEY,
  code_hash text NOT NULL UNIQUE,
  code_last4 text NOT NULL,
  max_uses int NOT NULL CHECK (max_uses > 0),
  uses int NOT NULL DEFAULT 0 CHECK (uses >= 0 AND uses <= max_uses),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  note text,
  created_at timestamptz NOT NULL
);

CREATE TABLE app.registrations (
  id uuid PRIMARY KEY,
  invite_id uuid NOT NULL REFERENCES app.invites(id),
  channel text NOT NULL CHECK (channel IN ('email','phone')),
  address text NOT NULL,
  otp_hash text,                -- NULL: địa chỉ đã có tài khoản → không bao giờ xác minh được
  otp_expires_at timestamptz NOT NULL,
  attempts int NOT NULL DEFAULT 0,
  verified_at timestamptz,
  verification_token_hash text UNIQUE,
  completed_at timestamptz,
  created_at timestamptz NOT NULL
);

CREATE TABLE app.otp_sends (address text NOT NULL, purpose text NOT NULL, sent_at timestamptz NOT NULL);
CREATE INDEX otp_sends_addr ON app.otp_sends(address, sent_at);

CREATE TABLE app.recoveries (
  id uuid PRIMARY KEY,
  user_id uuid REFERENCES app.users(id) ON DELETE CASCADE,
  otp_hash text,
  otp_expires_at timestamptz NOT NULL,
  attempts int NOT NULL DEFAULT 0,
  used_at timestamptz,
  created_at timestamptz NOT NULL
);

CREATE TABLE app.sessions (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES app.users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);
CREATE INDEX sessions_user ON app.sessions(user_id);

CREATE TABLE app.login_failures (key text NOT NULL, at timestamptz NOT NULL);
CREATE INDEX login_failures_key ON app.login_failures(key, at);

CREATE TABLE app.contact_groups (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES app.users(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL
);
CREATE UNIQUE INDEX contact_groups_name ON app.contact_groups(user_id, lower(name));
CREATE UNIQUE INDEX contact_groups_default ON app.contact_groups(user_id) WHERE is_default;

CREATE TABLE app.friend_requests (
  id uuid PRIMARY KEY,
  from_user uuid NOT NULL REFERENCES app.users(id) ON DELETE CASCADE,
  to_user uuid NOT NULL REFERENCES app.users(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('pending','accepted','declined','cancelled')),
  suppressed boolean NOT NULL DEFAULT false, -- người nhận đã chặn người gửi: ẩn với người nhận, không tiết lộ cho người gửi
  created_at timestamptz NOT NULL,
  decided_at timestamptz,
  CHECK (from_user <> to_user)
);
CREATE UNIQUE INDEX friend_requests_pending ON app.friend_requests(from_user, to_user) WHERE status = 'pending';

-- Hai dòng cho mỗi quan hệ (mỗi phía có nhóm riêng).
CREATE TABLE app.friendships (
  user_id uuid NOT NULL REFERENCES app.users(id) ON DELETE CASCADE,
  friend_id uuid NOT NULL REFERENCES app.users(id) ON DELETE CASCADE,
  group_id uuid NOT NULL REFERENCES app.contact_groups(id),
  created_at timestamptz NOT NULL,
  PRIMARY KEY (user_id, friend_id)
);

CREATE TABLE app.blocks (
  user_id uuid NOT NULL REFERENCES app.users(id) ON DELETE CASCADE,
  blocked_id uuid NOT NULL REFERENCES app.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (user_id, blocked_id)
);

CREATE TABLE app.buzz_rate (
  from_user uuid NOT NULL, to_user uuid NOT NULL, last_at timestamptz NOT NULL,
  PRIMARY KEY (from_user, to_user)
);

CREATE TABLE app.idempotency (
  user_id uuid NOT NULL, key text NOT NULL, route text NOT NULL,
  status int NOT NULL, body jsonb NOT NULL, created_at timestamptz NOT NULL,
  PRIMARY KEY (user_id, key)
);

-- Chỉ dùng khi YC_SMS_PROVIDER=fake (môi trường thử).
CREATE TABLE app.fake_sms_outbox (id bigserial PRIMARY KEY, phone text NOT NULL, body text NOT NULL, created_at timestamptz NOT NULL);

CREATE TABLE app.job_runs (
  id bigserial PRIMARY KEY, job text NOT NULL, ran_at timestamptz NOT NULL,
  ok boolean NOT NULL, deleted bigint NOT NULL DEFAULT 0, error text
);

-- Tham số vận hành đọc được từ SQL (job xóa, RPC lịch sử). Đổi bằng: UPDATE app.settings SET value='..' WHERE key='..'.
CREATE TABLE app.settings (key text PRIMARY KEY, value text NOT NULL);
INSERT INTO app.settings(key, value) VALUES
  ('message_ttl_days', '30'),        -- tin nhắn tự xóa sau 30 ngày (Defaults.MESSAGE_TTL_DAYS)
  ('presence_timeout_sec', '60'),    -- quá 60 giây không có nhịp tim → coi như offline (Defaults.PRESENCE_TIMEOUT_SEC)
  ('message_max_chars', '4000');

-- Tin nhắn 1-1 (thay MAM của Prosody). (sender_id, origin_id) duy nhất = khóa chống trùng khi client gửi lại.
CREATE TABLE app.messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sender_id uuid NOT NULL REFERENCES app.users(id) ON DELETE CASCADE,
  recipient_id uuid NOT NULL REFERENCES app.users(id) ON DELETE CASCADE,
  origin_id text NOT NULL CHECK (char_length(origin_id) BETWEEN 1 AND 64),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
  created_at timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz,
  CHECK (sender_id <> recipient_id),
  UNIQUE (sender_id, origin_id)
);
CREATE INDEX messages_recipient ON app.messages(recipient_id, created_at);
CREATE INDEX messages_sender ON app.messages(sender_id, created_at);
CREATE INDEX messages_created ON app.messages(created_at);

-- Nhịp tim hiện diện (client gửi ~25 giây/lần). Chỉ dùng để quyết định Buzz có giao được không;
-- hiển thị Online/Bận/Vắng cho bạn bè đi qua Supabase Realtime Presence.
CREATE TABLE app.presence (
  user_id uuid PRIMARY KEY REFERENCES app.users(id) ON DELETE CASCADE,
  mode text NOT NULL CHECK (mode IN ('online','busy','away','invisible','offline')),
  seen_at timestamptz NOT NULL
);

-- Phiên Supabase Auth (dùng cho Realtime/RPC) ↔ phiên của app. Thu hồi phiên app thì phiên Supabase tương ứng hết quyền ngay.
CREATE TABLE app.sb_sessions (
  sb_session_id uuid PRIMARY KEY,
  app_session_id uuid NOT NULL REFERENCES app.sessions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES app.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL
);
CREATE INDEX sb_sessions_app ON app.sb_sessions(app_session_id);

-- Phòng thủ chiều sâu: bật RLS, không có policy → các role anon/authenticated không đọc được bảng nào kể cả khi lỡ cấp quyền.
DO $$ DECLARE t text; BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'app' LOOP
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
