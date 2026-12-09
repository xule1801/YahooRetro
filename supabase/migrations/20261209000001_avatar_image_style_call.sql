-- Tính năng 2026-12-09: ảnh đại diện, kiểu chữ trong tin nhắn, gửi ảnh trong chat, tín hiệu cuộc gọi video/thoại.
-- Tương thích ngược: client cũ vẫn gọi yc_send_message 3 tham số và đọc yc_history như trước (cột mới bị bỏ qua).

-------------------------------------------------------------------------------
-- Ảnh đại diện 256×256 (client tự cắt/thu nhỏ; API kiểm tra kích thước thật từ header ảnh)
-------------------------------------------------------------------------------
CREATE TABLE app.avatars (
  user_id uuid PRIMARY KEY REFERENCES app.users(id) ON DELETE CASCADE,
  mime text NOT NULL CHECK (mime IN ('image/jpeg', 'image/png')),
  data bytea NOT NULL CHECK (octet_length(data) BETWEEN 1 AND 200000),
  updated_at timestamptz NOT NULL
);
ALTER TABLE app.avatars ENABLE ROW LEVEL SECURITY;

-------------------------------------------------------------------------------
-- Tin nhắn: loại (text | image), kiểu chữ, thông tin ảnh. Dữ liệu ảnh để ở bảng riêng (không nằm trong payload Realtime).
-------------------------------------------------------------------------------
ALTER TABLE app.messages
  ADD COLUMN kind text NOT NULL DEFAULT 'text' CHECK (kind IN ('text', 'image')),
  ADD COLUMN style jsonb,
  ADD COLUMN image jsonb; -- {mime, width, height, bytes}
ALTER TABLE app.messages DROP CONSTRAINT IF EXISTS messages_body_check;
ALTER TABLE app.messages ADD CONSTRAINT messages_body_kind_check CHECK (
  (kind = 'text' AND char_length(body) BETWEEN 1 AND 4000) OR
  (kind = 'image' AND char_length(body) <= 500 AND image IS NOT NULL));

CREATE TABLE app.message_images (
  message_id uuid PRIMARY KEY REFERENCES app.messages(id) ON DELETE CASCADE, -- job xóa tin quá hạn xóa luôn ảnh
  data bytea NOT NULL CHECK (octet_length(data) BETWEEN 1 AND 400000)
);
ALTER TABLE app.message_images ENABLE ROW LEVEL SECURITY;

-- Chuẩn hóa kiểu chữ (giống cleanStyle trong packages/contracts): chỉ giữ phông/cỡ trong danh sách, màu #rrggbb, cờ true.
CREATE FUNCTION app.clean_style(p jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE out jsonb := '{}'::jsonb;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN RETURN NULL; END IF;
  IF p->>'font' IN ('Arial', 'Tahoma', 'Segoe UI', 'Verdana', 'Times New Roman', 'Georgia', 'Courier New', 'Comic Sans MS', 'Trebuchet MS')
     AND jsonb_typeof(p->'font') = 'string' THEN
    out := out || jsonb_build_object('font', p->>'font');
  END IF;
  IF jsonb_typeof(p->'size') = 'number' AND (p->>'size') IN ('8', '9', '10', '11', '12', '14', '16', '18', '20', '24') THEN
    out := out || jsonb_build_object('size', (p->>'size')::int);
  END IF;
  IF jsonb_typeof(p->'color') = 'string' AND p->>'color' ~ '^#[0-9a-fA-F]{6}$' THEN
    out := out || jsonb_build_object('color', lower(p->>'color'));
  END IF;
  IF p->'bold' = 'true'::jsonb THEN out := out || '{"bold": true}'; END IF;
  IF p->'italic' = 'true'::jsonb THEN out := out || '{"italic": true}'; END IF;
  IF p->'underline' = 'true'::jsonb THEN out := out || '{"underline": true}'; END IF;
  RETURN nullif(out, '{}'::jsonb);
END $$;

-- Lõi gửi tin dùng chung cho RPC yc_send_message (văn bản) và API POST /v1/messages/image (ảnh).
-- Không cấp cho client: chỉ gọi được từ hàm SECURITY DEFINER khác hoặc từ API (role postgres).
CREATE FUNCTION app.deliver_message(p_me uuid, p_to uuid, p_origin_id text, p_body text, p_kind text,
  p_style jsonb, p_image jsonb, p_image_data bytea) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  m app.messages;
  payload jsonb;
  st jsonb := app.clean_style(p_style);
BEGIN
  IF p_origin_id IS NULL OR char_length(p_origin_id) NOT BETWEEN 1 AND 64 THEN
    RAISE EXCEPTION USING MESSAGE = 'INVALID_INPUT', ERRCODE = '22023';
  END IF;
  IF p_kind = 'text' THEN
    IF p_body IS NULL OR btrim(p_body) = '' OR char_length(p_body) > app.setting_int('message_max_chars') THEN
      RAISE EXCEPTION USING MESSAGE = 'INVALID_INPUT', ERRCODE = '22023';
    END IF;
  ELSIF p_kind = 'image' THEN
    IF p_image IS NULL OR p_image_data IS NULL OR char_length(coalesce(p_body, '')) > 500 THEN
      RAISE EXCEPTION USING MESSAGE = 'INVALID_INPUT', ERRCODE = '22023';
    END IF;
  ELSE
    RAISE EXCEPTION USING MESSAGE = 'INVALID_INPUT', ERRCODE = '22023';
  END IF;
  SELECT * INTO m FROM app.messages WHERE sender_id = p_me AND origin_id = p_origin_id;
  IF FOUND THEN
    RETURN jsonb_build_object('id', m.id, 'originId', m.origin_id, 'ts', m.created_at);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM app.friendships WHERE user_id = p_me AND friend_id = p_to) THEN
    RAISE EXCEPTION USING MESSAGE = 'NOT_FRIENDS', ERRCODE = '42501';
  END IF;
  INSERT INTO app.messages(sender_id, recipient_id, origin_id, body, kind, style, image)
    VALUES (p_me, p_to, p_origin_id, coalesce(p_body, ''), p_kind, st, p_image)
    ON CONFLICT (sender_id, origin_id) DO NOTHING RETURNING * INTO m;
  IF NOT FOUND THEN -- đua với một lần gửi lại song song
    SELECT * INTO m FROM app.messages WHERE sender_id = p_me AND origin_id = p_origin_id;
    RETURN jsonb_build_object('id', m.id, 'originId', m.origin_id, 'ts', m.created_at);
  END IF;
  IF p_kind = 'image' THEN INSERT INTO app.message_images(message_id, data) VALUES (m.id, p_image_data); END IF;
  payload := jsonb_build_object('id', m.id, 'from', p_me, 'to', p_to, 'originId', m.origin_id, 'body', m.body, 'ts', m.created_at,
    'kind', m.kind, 'style', m.style, 'image', m.image);
  PERFORM app.notify(p_to, 'message', payload);
  PERFORM app.notify(p_me, 'message', payload); -- đồng bộ các máy khác của chính mình
  RETURN jsonb_build_object('id', m.id, 'originId', m.origin_id, 'ts', m.created_at);
END $$;
REVOKE ALL ON FUNCTION app.deliver_message(uuid, uuid, text, text, text, jsonb, jsonb, bytea) FROM PUBLIC, anon, authenticated;

-- Gửi tin văn bản, có thể kèm kiểu chữ. Thay bản 3 tham số (client cũ gọi không có p_style vẫn chạy nhờ DEFAULT).
DROP FUNCTION public.yc_send_message(uuid, text, text);
CREATE FUNCTION public.yc_send_message(p_to uuid, p_origin_id text, p_body text, p_style jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  RETURN app.deliver_message(app.require_uid(), p_to, p_origin_id, p_body, 'text', p_style, NULL, NULL);
END $$;

-- Lịch sử: thêm kind/style/image (không kèm dữ liệu ảnh; client tải riêng bằng yc_message_image khi hiển thị).
DROP FUNCTION public.yc_history(timestamptz, uuid, int);
CREATE FUNCTION public.yc_history(p_after_ts timestamptz DEFAULT NULL, p_after_id uuid DEFAULT NULL, p_limit int DEFAULT 500)
RETURNS TABLE (id uuid, sender_id uuid, recipient_id uuid, origin_id text, body text, ts timestamptz, delivered boolean,
  kind text, style jsonb, image jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  me uuid := app.require_uid();
  cutoff timestamptz := now() - make_interval(days => app.setting_int('message_ttl_days'));
BEGIN
  RETURN QUERY
  SELECT m.id, m.sender_id, m.recipient_id, m.origin_id, m.body, m.created_at, m.delivered_at IS NOT NULL, m.kind, m.style, m.image
  FROM app.messages m
  WHERE (m.sender_id = me OR m.recipient_id = me)
    AND m.created_at > cutoff
    AND (p_after_ts IS NULL OR (m.created_at, m.id) > (p_after_ts, coalesce(p_after_id, '00000000-0000-0000-0000-000000000000'::uuid)))
  ORDER BY m.created_at, m.id
  LIMIT least(greatest(coalesce(p_limit, 500), 1), 1000);
END $$;

-- Dữ liệu một ảnh trong chat (base64). Chỉ người gửi/người nhận, chỉ khi tin còn trong hạn.
CREATE FUNCTION public.yc_message_image(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  me uuid := app.require_uid();
  r record;
BEGIN
  SELECT m.image->>'mime' AS mime, i.data INTO r
  FROM app.messages m JOIN app.message_images i ON i.message_id = m.id
  WHERE m.id = p_id AND (m.sender_id = me OR m.recipient_id = me)
    AND m.created_at > now() - make_interval(days => app.setting_int('message_ttl_days'));
  IF NOT FOUND THEN RAISE EXCEPTION USING MESSAGE = 'NOT_FOUND', ERRCODE = 'P0002'; END IF;
  RETURN jsonb_build_object('mime', r.mime, 'data', encode(r.data, 'base64'));
END $$;

-------------------------------------------------------------------------------
-- Tín hiệu cuộc gọi video/thoại (WebRTC ngang hàng). Server chỉ chuyển tiếp giữa hai người bạn, không lưu.
-------------------------------------------------------------------------------
CREATE FUNCTION public.yc_call_signal(p_to uuid, p_call_id text, p_kind text, p_data jsonb DEFAULT '{}'::jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  me uuid := app.require_uid();
  payload jsonb;
BEGIN
  IF p_call_id IS NULL OR p_call_id !~ '^[A-Za-z0-9-]{8,64}$'
     OR p_kind NOT IN ('invite', 'accept', 'decline', 'cancel', 'busy', 'end', 'ice')
     OR octet_length(coalesce(p_data, '{}'::jsonb)::text) > 16000 OR jsonb_typeof(coalesce(p_data, '{}'::jsonb)) <> 'object' THEN
    RAISE EXCEPTION USING MESSAGE = 'INVALID_INPUT', ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM app.friendships WHERE user_id = me AND friend_id = p_to) THEN
    RAISE EXCEPTION USING MESSAGE = 'NOT_FRIENDS', ERRCODE = '42501';
  END IF;
  payload := jsonb_build_object('from', me, 'callId', p_call_id, 'kind', p_kind, 'data', coalesce(p_data, '{}'::jsonb));
  PERFORM realtime.send(payload, 'call', 'user:' || p_to::text, true);
  -- Nghe/từ chối trên một máy → các máy khác của chính mình ngừng đổ chuông.
  IF p_kind IN ('accept', 'decline') THEN
    PERFORM realtime.send(payload || jsonb_build_object('self', true, 'peer', p_to), 'call', 'user:' || me::text, true);
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.yc_send_message(uuid, text, text, jsonb), public.yc_history(timestamptz, uuid, int),
  public.yc_message_image(uuid), public.yc_call_signal(uuid, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.yc_send_message(uuid, text, text, jsonb), public.yc_history(timestamptz, uuid, int),
  public.yc_message_image(uuid), public.yc_call_signal(uuid, text, text, jsonb) TO authenticated;
