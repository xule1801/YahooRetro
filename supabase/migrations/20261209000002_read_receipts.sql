-- Trạng thái "đã xem" của tin nhắn + tin chưa đọc (nick in đậm trong danh bạ).
--
-- read_at      : người nhận đã mở xem tin (dùng cho trạng thái chưa đọc của CHÍNH người nhận, đồng bộ giữa các máy).
-- read_hidden  : người nhận xem tin khi đang Ẩn → KHÔNG báo "đã xem" cho người gửi, kể cả về sau
--                (người gửi không bao giờ biết người đang Ẩn đã mở tin).

ALTER TABLE app.messages
  ADD COLUMN read_at timestamptz,
  ADD COLUMN read_hidden boolean NOT NULL DEFAULT false;

-- Người nhận đánh dấu đã xem. p_hidden = client đang Ẩn. Server cũng tự coi là Ẩn nếu nhịp tim gần nhất báo Ẩn
-- (phòng thủ chiều sâu: client lỗi/cũ cũng không làm lộ).
CREATE FUNCTION public.yc_ack_read(p_ids uuid[], p_hidden boolean DEFAULT false) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  me uuid := app.require_uid();
  hidden boolean := coalesce(p_hidden, false)
    OR EXISTS (SELECT 1 FROM app.presence p WHERE p.user_id = me AND p.mode = 'invisible');
  r record;
  n int := 0;
BEGIN
  IF p_ids IS NULL OR cardinality(p_ids) > 500 THEN RAISE EXCEPTION USING MESSAGE = 'INVALID_INPUT', ERRCODE = '22023'; END IF;
  FOR r IN
    UPDATE app.messages
       SET read_at = now(), read_hidden = hidden,
           delivered_at = CASE WHEN hidden THEN delivered_at ELSE coalesce(delivered_at, now()) END
     WHERE id = ANY (p_ids) AND recipient_id = me AND read_at IS NULL
    RETURNING id, sender_id, origin_id
  LOOP
    IF NOT hidden THEN
      PERFORM app.notify(r.sender_id, 'seen', jsonb_build_object('id', r.id, 'originId', r.origin_id, 'peer', me));
    END IF;
    -- Các máy khác của chính mình: bỏ trạng thái chưa đọc.
    PERFORM app.notify(me, 'seen', jsonb_build_object('id', r.id, 'originId', r.origin_id, 'peer', r.sender_id, 'self', true));
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.yc_ack_read(uuid[], boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.yc_ack_read(uuid[], boolean) TO authenticated;

-- Lịch sử: thêm cột read. Với tin mình nhận: mình đã xem chưa. Với tin mình gửi: bạn đã xem chưa
-- (xem khi đang Ẩn → luôn false với người gửi).
DROP FUNCTION public.yc_history(timestamptz, uuid, int);
CREATE FUNCTION public.yc_history(p_after_ts timestamptz DEFAULT NULL, p_after_id uuid DEFAULT NULL, p_limit int DEFAULT 500)
RETURNS TABLE (id uuid, sender_id uuid, recipient_id uuid, origin_id text, body text, ts timestamptz, delivered boolean,
  kind text, style jsonb, image jsonb, read boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  me uuid := app.require_uid();
  cutoff timestamptz := now() - make_interval(days => app.setting_int('message_ttl_days'));
BEGIN
  RETURN QUERY
  SELECT m.id, m.sender_id, m.recipient_id, m.origin_id, m.body, m.created_at, m.delivered_at IS NOT NULL, m.kind, m.style, m.image,
    m.read_at IS NOT NULL AND (m.recipient_id = me OR NOT m.read_hidden)
  FROM app.messages m
  WHERE (m.sender_id = me OR m.recipient_id = me)
    AND m.created_at > cutoff
    AND (p_after_ts IS NULL OR (m.created_at, m.id) > (p_after_ts, coalesce(p_after_id, '00000000-0000-0000-0000-000000000000'::uuid)))
  ORDER BY m.created_at, m.id
  LIMIT least(greatest(coalesce(p_limit, 500), 1), 1000);
END $$;
REVOKE ALL ON FUNCTION public.yc_history(timestamptz, uuid, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.yc_history(timestamptz, uuid, int) TO authenticated;
