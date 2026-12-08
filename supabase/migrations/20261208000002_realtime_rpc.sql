-- Thay Prosody/XMPP bằng Supabase Realtime + RPC. Thiết kế: docs/decisions/003-vercel-supabase.md.
--
-- Kênh (topic), đều là kênh PRIVATE (bắt buộc JWT + RLS trên realtime.messages):
--   user:<userId>      broadcast, chỉ chủ nhân đọc; chỉ server ghi (realtime.send trong RPC/API):
--                      message | receipt | buzz | event
--   presence:<userId>  Presence; chủ nhân track (Online/Bận/Vắng + status), chỉ bạn bè được nghe.
--                      Ẩn = không track (vẫn nhận tin trên user:<userId>).
--
-- Danh tính: JWT Supabase Auth (sub = userId của app). app.uid() còn đối chiếu claim session_id với phiên
-- của app (app.sb_sessions → app.sessions), nên đăng xuất / đổi mật khẩu / khóa tài khoản có hiệu lực ngay
-- với mọi RPC và mọi lần vào kênh, không phải chờ JWT hết hạn.

-------------------------------------------------------------------------------
-- Danh tính
-------------------------------------------------------------------------------
CREATE FUNCTION app.uid() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT s.user_id
  FROM app.sb_sessions sb
  JOIN app.sessions s ON s.id = sb.app_session_id
  JOIN app.users u ON u.id = s.user_id
  WHERE sb.sb_session_id = nullif(auth.jwt() ->> 'session_id', '')::uuid
    AND sb.user_id = auth.uid()
    AND s.revoked_at IS NULL AND s.expires_at > now() AND u.disabled_at IS NULL
$$;

CREATE FUNCTION app.require_uid() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE me uuid := app.uid();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION USING MESSAGE = 'UNAUTHENTICATED', ERRCODE = '28000'; END IF;
  RETURN me;
END $$;

-- Đọc tham số; thiếu dòng (ví dụ bảng settings bị xóa) thì dùng mặc định đã duyệt để không bao giờ "tắt" hạn 30 ngày.
CREATE FUNCTION app.setting_int(p_key text) RETURNS int
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(
    (SELECT value::int FROM app.settings WHERE key = p_key),
    CASE p_key WHEN 'message_ttl_days' THEN 30 WHEN 'presence_timeout_sec' THEN 60 WHEN 'message_max_chars' THEN 4000 END)
$$;

-------------------------------------------------------------------------------
-- Quyền vào kênh Realtime
-------------------------------------------------------------------------------
CREATE FUNCTION app.can_access_topic(p_topic text, p_extension text, p_write boolean) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE me uuid := app.uid();
BEGIN
  IF me IS NULL OR p_topic IS NULL THEN RETURN false; END IF;
  IF p_extension = 'broadcast' THEN
    -- Client không bao giờ tự phát broadcast (chống giả mạo tin/Buzz/sự kiện); chỉ đọc kênh của mình.
    RETURN NOT p_write AND p_topic = 'user:' || me::text;
  ELSIF p_extension = 'presence' THEN
    IF p_topic = 'presence:' || me::text THEN RETURN true; END IF;
    IF p_write OR p_topic !~ '^presence:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN false; END IF;
    RETURN EXISTS (SELECT 1 FROM app.friendships f WHERE f.user_id = me AND f.friend_id = substr(p_topic, 10)::uuid);
  END IF;
  RETURN false;
END $$;

GRANT USAGE ON SCHEMA app TO authenticated;
GRANT EXECUTE ON FUNCTION app.uid(), app.can_access_topic(text, text, boolean) TO authenticated;

CREATE POLICY zahu_realtime_read ON realtime.messages FOR SELECT TO authenticated
  USING (app.can_access_topic((SELECT realtime.topic()), extension, false));
CREATE POLICY zahu_realtime_write ON realtime.messages FOR INSERT TO authenticated
  WITH CHECK (app.can_access_topic((SELECT realtime.topic()), extension, true));

-------------------------------------------------------------------------------
-- Sự kiện server → client (dùng chung cho API và RPC). Gửi trong giao dịch: chỉ phát đi khi giao dịch commit.
-------------------------------------------------------------------------------
CREATE FUNCTION app.notify(p_user uuid, p_event text, p_payload jsonb DEFAULT '{}'::jsonb) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  SELECT realtime.send(p_payload, p_event, 'user:' || p_user::text, true)
$$;

-------------------------------------------------------------------------------
-- RPC cho client (PostgREST /rest/v1/rpc/...). Chỉ role authenticated, luôn kiểm tra app.require_uid().
-------------------------------------------------------------------------------

-- Gửi tin 1-1. Trả {id, originId, ts}: ts là giờ server = xác nhận "đã lưu". Gửi lại cùng originId → trả lại đúng kết quả cũ, không lưu thêm.
CREATE FUNCTION public.yc_send_message(p_to uuid, p_origin_id text, p_body text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  me uuid := app.require_uid();
  m app.messages;
  payload jsonb;
BEGIN
  IF p_origin_id IS NULL OR char_length(p_origin_id) NOT BETWEEN 1 AND 64 THEN
    RAISE EXCEPTION USING MESSAGE = 'INVALID_INPUT', ERRCODE = '22023';
  END IF;
  IF p_body IS NULL OR btrim(p_body) = '' OR char_length(p_body) > app.setting_int('message_max_chars') THEN
    RAISE EXCEPTION USING MESSAGE = 'INVALID_INPUT', ERRCODE = '22023';
  END IF;
  SELECT * INTO m FROM app.messages WHERE sender_id = me AND origin_id = p_origin_id;
  IF FOUND THEN
    RETURN jsonb_build_object('id', m.id, 'originId', m.origin_id, 'ts', m.created_at);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM app.friendships WHERE user_id = me AND friend_id = p_to) THEN
    RAISE EXCEPTION USING MESSAGE = 'NOT_FRIENDS', ERRCODE = '42501';
  END IF;
  INSERT INTO app.messages(sender_id, recipient_id, origin_id, body) VALUES (me, p_to, p_origin_id, p_body)
    ON CONFLICT (sender_id, origin_id) DO NOTHING RETURNING * INTO m;
  IF NOT FOUND THEN -- đua với một lần gửi lại song song
    SELECT * INTO m FROM app.messages WHERE sender_id = me AND origin_id = p_origin_id;
    RETURN jsonb_build_object('id', m.id, 'originId', m.origin_id, 'ts', m.created_at);
  END IF;
  payload := jsonb_build_object('id', m.id, 'from', me, 'to', p_to, 'originId', m.origin_id, 'body', m.body, 'ts', m.created_at);
  PERFORM app.notify(p_to, 'message', payload);
  PERFORM app.notify(me, 'message', payload); -- đồng bộ các máy khác của chính mình
  RETURN jsonb_build_object('id', m.id, 'originId', m.origin_id, 'ts', m.created_at);
END $$;

-- Lịch sử trong hạn (mặc định 30 ngày), phân trang theo (ts, id). Lọc ở lớp đọc nên job xóa chậm cũng không lộ tin quá hạn.
CREATE FUNCTION public.yc_history(p_after_ts timestamptz DEFAULT NULL, p_after_id uuid DEFAULT NULL, p_limit int DEFAULT 500)
RETURNS TABLE (id uuid, sender_id uuid, recipient_id uuid, origin_id text, body text, ts timestamptz, delivered boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  me uuid := app.require_uid();
  cutoff timestamptz := now() - make_interval(days => app.setting_int('message_ttl_days'));
BEGIN
  RETURN QUERY
  SELECT m.id, m.sender_id, m.recipient_id, m.origin_id, m.body, m.created_at, m.delivered_at IS NOT NULL
  FROM app.messages m
  WHERE (m.sender_id = me OR m.recipient_id = me)
    AND m.created_at > cutoff
    AND (p_after_ts IS NULL OR (m.created_at, m.id) > (p_after_ts, coalesce(p_after_id, '00000000-0000-0000-0000-000000000000'::uuid)))
  ORDER BY m.created_at, m.id
  LIMIT least(greatest(coalesce(p_limit, 500), 1), 1000);
END $$;

-- Người nhận xác nhận "đã chuyển". Client đang Ẩn không gọi (receipt sẽ lộ việc đang kết nối).
CREATE FUNCTION public.yc_ack_delivered(p_ids uuid[]) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  me uuid := app.require_uid();
  r record;
  n int := 0;
BEGIN
  IF p_ids IS NULL OR cardinality(p_ids) > 500 THEN RAISE EXCEPTION USING MESSAGE = 'INVALID_INPUT', ERRCODE = '22023'; END IF;
  FOR r IN
    UPDATE app.messages SET delivered_at = now()
    WHERE id = ANY (p_ids) AND recipient_id = me AND delivered_at IS NULL
    RETURNING id, sender_id, origin_id
  LOOP
    PERFORM app.notify(r.sender_id, 'receipt', jsonb_build_object('id', r.id, 'originId', r.origin_id, 'peer', me));
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

-- Nhịp tim hiện diện (~25 giây/lần và mỗi lần đổi trạng thái). API dùng để quyết định Buzz có giao được không.
CREATE FUNCTION public.yc_heartbeat(p_mode text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE me uuid := app.require_uid();
BEGIN
  IF p_mode NOT IN ('online', 'busy', 'away', 'invisible', 'offline') THEN
    RAISE EXCEPTION USING MESSAGE = 'INVALID_INPUT', ERRCODE = '22023';
  END IF;
  INSERT INTO app.presence(user_id, mode, seen_at) VALUES (me, p_mode, now())
    ON CONFLICT (user_id) DO UPDATE SET mode = EXCLUDED.mode, seen_at = EXCLUDED.seen_at;
END $$;

REVOKE ALL ON FUNCTION public.yc_send_message(uuid, text, text), public.yc_history(timestamptz, uuid, int),
  public.yc_ack_delivered(uuid[]), public.yc_heartbeat(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.yc_send_message(uuid, text, text), public.yc_history(timestamptz, uuid, int),
  public.yc_ack_delivered(uuid[]), public.yc_heartbeat(text) TO authenticated;

-------------------------------------------------------------------------------
-- Job xóa dữ liệu hết hạn (thay vòng lặp setInterval của API cũ). Chạy bằng pg_cron mỗi 15 phút.
-------------------------------------------------------------------------------
CREATE FUNCTION app.purge(p_now timestamptz DEFAULT now()) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  day_ago timestamptz := p_now - interval '1 day';
  deleted bigint;
BEGIN
  DELETE FROM app.messages WHERE created_at < p_now - make_interval(days => app.setting_int('message_ttl_days'));
  GET DIAGNOSTICS deleted = ROW_COUNT;
  DELETE FROM app.registrations WHERE created_at < day_ago;
  DELETE FROM app.recoveries WHERE created_at < day_ago;
  DELETE FROM app.otp_sends WHERE sent_at < day_ago;
  DELETE FROM app.login_failures WHERE at < day_ago;
  DELETE FROM app.idempotency WHERE created_at < day_ago;
  DELETE FROM app.fake_sms_outbox WHERE created_at < day_ago;
  DELETE FROM app.sessions WHERE expires_at < day_ago OR revoked_at < day_ago; -- kéo theo app.sb_sessions
  DELETE FROM app.nick_claims WHERE kind = 'held' AND released_at <= p_now;
  DELETE FROM app.presence WHERE seen_at < day_ago;
  DELETE FROM app.job_runs WHERE ran_at < p_now - interval '30 days';
  INSERT INTO app.job_runs(job, ran_at, ok, deleted) VALUES ('purge', p_now, true, deleted);
  RETURN jsonb_build_object('ok', true, 'deleted', deleted);
EXCEPTION WHEN OTHERS THEN
  INSERT INTO app.job_runs(job, ran_at, ok, error) VALUES ('purge', p_now, false, left(SQLERRM, 300));
  RETURN jsonb_build_object('ok', false, 'deleted', 0, 'error', SQLERRM);
END $$;

CREATE EXTENSION IF NOT EXISTS pg_cron;
SELECT cron.schedule('zahu-purge', '*/15 * * * *', 'SELECT app.purge()');
