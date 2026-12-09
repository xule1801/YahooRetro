# Contracts v1 (đã triển khai)

Nguồn sự thật cho mã lỗi, hằng số, namespace: [`packages/contracts/index.js`](../packages/contracts/index.js). Tài liệu này mô tả đúng những gì mã đang làm (cập nhật 2026-12-08: Vercel + Supabase, ADR 003). Các khác biệt so với bản nháp ở Cổng 1 được ghi ở cuối.

## 1. Quy ước chung

- REST JSON, tiền tố `/v1`. Môi trường thật: Vercel Function (`https://<project>.vercel.app`). Khi chạy bằng Node, API chỉ nghe `127.0.0.1`.
- Thời gian: ISO-8601 UTC, do **server** gán.
- Định danh: `userId` là UUID nội bộ, bất biến; user Supabase Auth ẩn có cùng id. `nick` chỉ dùng để tìm và hiển thị.
- Xác thực REST: `Authorization: Bearer <token>`. Token phiên ngẫu nhiên 256 bit, DB chỉ lưu SHA-256 của token. Hạn 30 ngày, bị thu hồi khi đăng xuất, đặt lại mật khẩu hoặc khóa tài khoản.
- Xác thực Realtime/RPC: `POST /v1/realtime/session` trả phiên Supabase Auth (JWT 10 phút + refresh token; supabase-js tự làm mới). Mọi RPC và mọi lần vào kênh đều kiểm tra phiên app tương ứng còn hiệu lực (`app.uid()`).
- Client từ chối `http://`/`ws://` tới máy không phải localhost (API và Supabase phải là `https://`), trừ khi chạy chế độ dev (`YC_DEV_INSECURE_TLS=1`, chỉ cho máy local).
- Idempotency: `POST /v1/friend-requests` và `POST /v1/buzz` nhận header `Idempotency-Key`. Lặp lại cùng key thì trả nguyên kết quả thành công lần trước (lưu 24 giờ).
- Lỗi: `{ "error": { "code", "message", "retryAfterSec"? } }`. Lỗi `429` có kèm header `Retry-After`.

## 2. Mã lỗi

| Code | HTTP | Ý nghĩa |
|---|---|---|
| `INVALID_INPUT` | 400 | Sai schema / mật khẩu < 10 ký tự / số điện thoại hoặc email sai định dạng |
| `UNAUTHENTICATED` | 401 | Thiếu/hết hạn phiên; sai thông tin đăng nhập (một phản hồi chung, không lộ tài khoản có tồn tại) |
| `NOT_FOUND` | 404 | Không tồn tại hoặc không thuộc quyền của bạn (không phân biệt hai trường hợp) |
| `INVITE_INVALID` | 400 | Mã mời sai, hết hạn, đã dùng hết hoặc đã bị thu hồi (một mã chung) |
| `VERIFICATION_FAILED` | 400 | OTP sai, hết hạn hoặc vượt số lần thử |
| `NICK_INVALID` | 400 | Không khớp `^[A-Za-z0-9_]{3,32}$` |
| `NICK_UNAVAILABLE` | 409 | Đã có người dùng, đang trong thời gian giữ 30 ngày, hoặc nick dành riêng |
| `CONFLICT` | 409 | Đã là bạn / đang chặn người đó / trùng tên nhóm |
| `RATE_LIMITED` | 429 | OTP (5/giờ/địa chỉ), đăng nhập (10 lần sai/15 phút/tài khoản, 30/15 phút/IP), Buzz (1/10 giây/cặp) |
| `RECIPIENT_UNAVAILABLE` | 409 | Buzz: người nhận Offline, Ẩn hoặc không xác nhận được việc chuyển. **Body giống hệt nhau** ở cả ba trường hợp |
| `NOT_FRIENDS` | 403 | Buzz/chat với người không phải bạn bè. Cũng dùng khi đã bị chặn, để không lộ việc chặn |

## 3. Endpoint REST

| Phương thức + đường dẫn | Mô tả |
|---|---|
| `POST /v1/registration/start` `{inviteCode, channel: email\|phone, address}` | → `202 {registrationId}`. Kiểm tra mã mời nhưng **không** tiêu thụ lượt. Nếu địa chỉ đã có tài khoản: phản hồi vẫn y hệt, nhưng gửi thông báo thay vì OTP |
| `POST /v1/registration/verify` `{registrationId, otp}` | → `{verificationToken}` (OTP 6 số, hạn 10 phút, tối đa 5 lần thử) |
| `POST /v1/registration/complete` `{verificationToken, password, nick}` | → `201 {userId, nick, token, expiresAt}`. Chạy trong một giao dịch: khóa mã mời (`FOR NO KEY UPDATE`), tăng lượt dùng, tạo user, nhận nick, tạo nhóm mặc định "Bạn bè" |
| `POST /v1/auth/login` `{identifier: nick\|email\|phone, password}` | → `{userId, nick, token, expiresAt}` |
| `POST /v1/auth/logout` | → `204` |
| `POST /v1/auth/recovery/start` `{address}` | → luôn `202 {recoveryId}` |
| `POST /v1/auth/recovery/complete` `{recoveryId, otp, newPassword}` | → `204`. Thu hồi mọi phiên (kể cả quyền Realtime/RPC, ngay lập tức), gửi sự kiện `session.revoked` |
| `GET /v1/me` | → `{userId, nick, channel, avatarVersion}` (`avatarVersion`: chuỗi, đổi mỗi lần đổi ảnh; `null` = chưa có ảnh) |
| `PUT /v1/me/avatar` `{data: base64}` | → `{avatarVersion}`. Chỉ nhận JPEG/PNG **đúng 256×256**, tối đa 200 KB (server đọc kích thước thật từ header ảnh). Bạn bè nhận sự kiện `contacts.changed` |
| `DELETE /v1/me/avatar` | → `204` |
| `GET /v1/users/:userId/avatar` | → `{mime, data: base64, avatarVersion}`. Chỉ ảnh của mình hoặc của bạn bè; trường hợp khác `404` |
| `POST /v1/messages/image` `{toUserId, originId, data: base64, caption?}` | → `201 {id, originId, ts}`. JPEG/PNG tối đa **640×480**, 400 KB; chú thích tối đa 500 ký tự. Chống trùng theo `originId` như tin văn bản; chỉ gửi cho bạn bè (`403 NOT_FRIENDS`). Ảnh quá cỡ: `400`; thân request quá lớn: `413` |
| `PUT /v1/me/password` `{currentPassword, newPassword}` | → `204`, thu hồi các phiên khác |
| `PUT /v1/me/nick` `{nick}` | → `{userId, nick}`. Nick cũ được giữ 30 ngày (chủ cũ vẫn lấy lại được). Bạn bè nhận sự kiện `nick.changed` |
| `GET /v1/users/lookup?nick=` | → `{userId, nick}` hoặc `404`. So khớp chính xác, không phân biệt hoa/thường. Không trả trạng thái |
| `POST /v1/realtime/session` | → `{url, publishableKey, accessToken, refreshToken, expiresAt, userId}` — dùng với supabase-js |
| `POST /v1/friend-requests` `{toUserId}` | → `201 {requestId, status: pending\|accepted}`. Nếu hai bên mời nhau thì tự thành bạn. Nếu người nhận đang chặn người gửi: phản hồi như bình thường, nhưng lời mời bị ẩn với người nhận |
| `GET /v1/friend-requests?direction=in\|out` | → `{requests: [{requestId, userId, nick, createdAt}]}` |
| `POST /v1/friend-requests/:id/accept\|decline\|cancel` | → `204`. Chỉ người nhận được accept/decline, chỉ người gửi được cancel; trường hợp khác trả `404` |
| `DELETE /v1/friends/:userId` | → `204`, gỡ liên kết hai chiều |
| `POST /v1/blocks` `{userId}` / `DELETE /v1/blocks/:userId` / `GET /v1/blocks` | Chặn: gỡ bạn, hủy lời mời mình đã gửi, ẩn lời mời từ người bị chặn |
| `GET /v1/contacts` | → `{groups: [{groupId, name, isDefault, contacts: [{userId, nick, avatarVersion}]}]}`. Hiện diện lấy qua Realtime Presence, không qua REST |
| `POST /v1/groups` `{name}` / `PATCH /v1/groups/:id` / `DELETE /v1/groups/:id` | Nhóm của riêng mỗi người. Xóa nhóm thì bạn bè trong nhóm chuyển về nhóm mặc định; không xóa được nhóm mặc định |
| `PUT /v1/contacts/:userId/group` `{groupId}` | Chuyển một bạn sang nhóm khác |
| `POST /v1/buzz` `{toUserId}` | → `202 {buzzId, expiresAt}` (hạn 5 giây) \| `409 RECIPIENT_UNAVAILABLE` (Offline, Ẩn hoặc quá 60 giây không có nhịp tim) \| `429` \| `403 NOT_FRIENDS`. Không xếp hàng, không phát lại |
| `GET /healthz` | → `{ok, lastPurge}` (`lastPurge` do pg_cron ghi mỗi 15 phút) |

Quản trị (mã mời, khóa tài khoản, purge, backup) **chỉ có qua CLI trên máy quản trị** (nối DB bằng chuỗi kết nối bí mật), không có endpoint mạng. Xem `docs/operations.md`.

## 4. Realtime + RPC (client ↔ Supabase)

| Kênh / RPC | Ý nghĩa |
|---|---|
| Kênh private `user:<myId>`, broadcast | Chỉ chủ nhân đọc được; chỉ server phát (client không có quyền phát). Sự kiện: `message` `{id, from, to, originId, body, ts, kind: text|image, style, image}` (ảnh: `image = {mime, width, height, bytes}`, dữ liệu ảnh tải riêng bằng `yc_message_image`); `call` `{from, callId, kind, data, self?, peer?}` (tín hiệu cuộc gọi); `receipt` `{id, originId, peer}`; `buzz` `{from, id, expires}` (client bỏ qua nếu đã quá `expires`); `event` `{type}` với `friend.request`, `friend.accepted`, `friend.removed`, `contacts.changed`, `nick.changed`, `session.revoked` |
| Kênh private `presence:<userId>`, presence | Chủ nhân `track({mode: online|busy|away, status})`; chỉ bạn bè được nghe. **Ẩn = không track** (bạn bè thấy Offline) nhưng vẫn nghe `user:<myId>`. Bên nhận chỉ chấp nhận mode hợp lệ và cắt `status` ở 140 ký tự |
| RPC `yc_send_message(p_to, p_origin_id, p_body, p_style?)` | → `{id, originId, ts}` = server **đã lưu** (giờ server). Chỉ gửi được cho bạn bè (`NOT_FRIENDS`). Gửi lại cùng `originId` → trả lại đúng kết quả cũ, không lưu thêm. Tối đa 4000 ký tự. `p_style` `{font, size, color, bold, italic, underline}` được server chuẩn hóa (`app.clean_style`: chỉ phông/cỡ trong danh sách `TextStyle` của contracts, màu `#rrggbb`); giá trị lạ bị bỏ |
| RPC `yc_history(p_after_ts?, p_after_id?, p_limit?)` | Tin của mình (gửi + nhận) trong hạn 30 ngày, phân trang theo `(ts, id)`, tối đa 1000/lần. Có thêm cột `kind`, `style`, `image` |
| RPC `yc_message_image(p_id)` | → `{mime, data: base64}` của một tin ảnh. Chỉ người gửi/người nhận, chỉ khi tin còn hạn; trường hợp khác `NOT_FOUND`. Ảnh bị xóa cùng tin sau 30 ngày |
| RPC `yc_call_signal(p_to, p_call_id, p_kind, p_data)` | Chuyển tiếp tín hiệu WebRTC tới bạn bè, **không lưu**. `p_kind`: `invite` `{sdp, video}` \| `accept` `{sdp}` \| `decline` \| `cancel` \| `busy` \| `end` \| `ice` `{candidate}`. `p_data` tối đa 16 KB. `accept`/`decline` còn được gửi về các máy khác của chính mình (`self: true`) để ngừng đổ chuông |
| RPC `yc_ack_delivered(p_ids uuid[])` | Người nhận xác nhận **đã chuyển** → người gửi nhận `receipt`. Client đang Ẩn không gọi |
| RPC `yc_heartbeat(p_mode)` | Nhịp tim ~25 giây/lần (`online|busy|away|invisible|offline`); dùng để quyết định Buzz |

Lỗi RPC trả trong `error.message`: `UNAUTHENTICATED` (phiên app đã thu hồi/hết hạn), `NOT_FRIENDS`, `INVALID_INPUT`. Người dùng `anon` (chưa đăng nhập) không gọi được RPC nào.

## 5. Thay đổi so với bản nháp Cổng 1

| Bản nháp | Đã triển khai | Lý do |
|---|---|---|
| Access token 15 phút + refresh token | Một token phiên 30 ngày, opaque, thu hồi được | Đơn giản hơn và vẫn thu hồi được ngay (kiểm tra DB ở mỗi request). Quy mô <100 người |
| `PUT /v1/me/presence` qua REST | Presence qua XMPP | Prosody đã phân phối presence theo quan hệ bạn bè; tránh có hai nguồn sự thật |
| WebSocket `/v1/events` | Headline XMPP `urn:yahoochat:event` | Dùng chung kết nối đã có, không lưu và không xếp hàng |
| Endpoint `/v1/admin/*` | CLI trên máy chủ | Không mở bề mặt quản trị ra Internet. Truy cập shell/SSH đóng vai trò xác thực mạnh |
| `xmpp://` (STARTTLS) cho client | `xmpps://` cổng 5223 | Chống tấn công hạ cấp STARTTLS (rà soát bảo mật) |
| Prosody/XMPP (`xmpps://` cổng 5223), MAM, roster, `mod_yc_policy` | Supabase Realtime + RPC + RLS (ADR 003, 2026-12-08) | Vercel không giữ được kết nối lâu dài; dùng dịch vụ realtime miễn phí của Supabase |
| `POST /v1/xmpp/token` (HMAC 5 phút) | `POST /v1/realtime/session` (Supabase Auth, JWT 10 phút + refresh) | Không tự ký JWT (Supabase không khuyến khích HS256); thu hồi ngay nhờ `app.uid()` |
| Server cắt dòng trạng thái 140 ký tự | Cả bên gửi và bên nhận đều cắt | Payload presence không đi qua RLS |
