# ADR 003 — Chuyển hạ tầng sang Vercel + Supabase (gói miễn phí)

- **Ngày:** 2026-12-08 · **Nhánh:** `vercel-host`
- **Yêu cầu của chủ dự án:** triển khai app trên Vercel; mọi cơ sở dữ liệu/máy chủ dùng gói miễn phí; có thể dùng Supabase hoặc Firebase.
- **Thay thế:** kiến trúc Prosody 13 + API Fastify + PostgreSQL tự host (ADR 001, ADR 002, `docs/deploy-oracle.md`).

## Bối cảnh

Vercel chỉ chạy hàm serverless theo từng request. Nó không giữ được kết nối TCP lâu dài, nên **không chạy được Prosody (XMPP, cổng 5223)**. Vì vậy phải đưa phần realtime (tin nhắn, trạng thái, Buzz, sự kiện) sang một dịch vụ khác có gói miễn phí.

## Quyết định

| Thành phần | Trước | Sau |
|---|---|---|
| API REST (tài khoản, mã mời, OTP, danh bạ, Buzz) | Fastify chạy liên tục trên máy chủ | **Cùng mã Fastify**, đóng gói thành **một Vercel Function** (`services/api/src/vercel.ts`, Build Output API) |
| Cơ sở dữ liệu | PostgreSQL 17 tự host | **Supabase Postgres** (schema `app` giữ gần nguyên) |
| Tin nhắn 1-1 + lịch sử 30 ngày | Prosody MAM | Bảng `app.messages` + RPC `yc_send_message` / `yc_history` |
| Realtime (tin đến, Buzz, sự kiện, xác nhận đã chuyển) | Stanza XMPP | **Supabase Realtime Broadcast**, kênh private `user:<id>`, phát bằng `realtime.send` trong giao dịch SQL |
| Trạng thái Online/Bận/Vắng/Ẩn | Presence XMPP | **Supabase Realtime Presence**, kênh private `presence:<id>` |
| Quyền (chỉ bạn bè, không giả mạo) | Module Lua `mod_yc_policy` | **RLS trên `realtime.messages`** + RPC `SECURITY DEFINER` |
| Danh tính cho realtime | Token HMAC 5 phút | **Supabase Auth**: API tạo phiên bằng admin API (generate_link → verify), không có mật khẩu Supabase |
| Job xóa tin quá hạn | `setInterval` trong API | **pg_cron** mỗi 15 phút (`app.purge()`) |
| Băm mật khẩu | `argon2` (native) | `hash-wasm` argon2id, cùng tham số (m=19 MiB, t=2, p=1) |

**Chọn Supabase, không chọn Firebase:** dữ liệu và luật nghiệp vụ đã viết cho PostgreSQL (khóa, giao dịch, ràng buộc duy nhất). Supabase giữ nguyên được những thứ đó và gom DB + Realtime + Auth vào một nơi. Firebase sẽ buộc phải viết lại toàn bộ dữ liệu sang NoSQL, và trên gói Spark chỉ cho tối đa 100 kết nối đồng thời.

**Không tự ký JWT:** Supabase không khuyến khích ký JWT bằng secret dùng chung (HS256) và đang chuyển sang khóa bất đối xứng. Vì vậy API không tự ký JWT mà dùng chính Supabase Auth để cấp phiên. Cách này chạy được với cả khóa kiểu cũ lẫn kiểu mới.

## Cơ chế chính

- **Phiên:** `POST /v1/realtime/session` cần phiên app hợp lệ. API tạo (nếu chưa có) một user Supabase Auth ẩn có **cùng id** với user app, email nội bộ `<id>@users.zahu.invalid` (không bao giờ gửi thư), rồi tạo phiên. Bảng `app.sb_sessions` nối `session_id` của Supabase với phiên app.
- **`app.uid()`** là nền của mọi RPC và mọi chính sách kênh. Hàm này chỉ trả về userId khi phiên Supabase gắn với một phiên app chưa thu hồi, chưa hết hạn, và tài khoản chưa bị khóa. Nhờ vậy, đăng xuất, đổi mật khẩu, khôi phục mật khẩu hay khóa tài khoản đều **có hiệu lực ngay**, không phải chờ JWT (10 phút) hết hạn.
- **Chống giả mạo:** client không có quyền phát broadcast. Chỉ server (`realtime.send` trong RPC/API) mới phát được message, buzz và event. Client chỉ được track presence trên kênh của chính mình.
- **Buzz:** API chỉ giao Buzz khi `app.presence` (client gửi nhịp tim mỗi ~25 giây) cho thấy người nhận đang Online/Bận/Vắng và còn nhịp tim trong 60 giây. Offline, Ẩn hay mất nhịp tim đều trả **cùng một phản hồi 409**.
- **Ẩn:** client không track presence (bạn bè thấy Offline) và không gửi xác nhận đã chuyển, nhưng vẫn nghe kênh `user:<id>` để nhận tin.

## Hệ quả / đánh đổi

- **Mất:** client XMPP bên thứ ba không còn dùng được (MVP vốn chỉ có client của dự án).
- **Độ trễ thu hồi kênh đang mở:** RLS của Realtime chỉ kiểm tra khi vào kênh và khi làm mới token. Client độc hại vẫn có thể nghe kênh đã mở thêm tối đa khoảng 10 phút (thời hạn JWT) sau khi bị thu hồi phiên. Gửi tin và gọi RPC thì bị chặn ngay. Client chính chủ ngắt kết nối ngay khi nhận sự kiện `session.revoked`.
- **Dòng trạng thái 140 ký tự** không còn bị server cắt (payload presence không qua được RLS). Thay vào đó, cả bên gửi và bên nhận đều cắt ở 140 ký tự và lọc trạng thái không hợp lệ (`presenceFromMetas`).
- **Giới hạn gói miễn phí:** xem `docs/deploy-vercel-supabase.md` §0. Đáng chú ý: Supabase Free **tạm dừng project sau 7 ngày không có hoạt động**, **không có bản sao lưu tải về được** (phải tự chạy `npm run cli -- backup create`), và mỗi kết nối Realtime vào được tối đa khoảng 100 kênh (≈ 98 bạn bè/người).
- **Vercel Hobby** chỉ dành cho mục đích cá nhân, phi thương mại.

## Kiểm chứng (2026-12-08, Supabase local qua Docker)

- API: 41/41 test (`npm test -w services/api`), gồm 9 test tích hợp Realtime/RLS thật (`realtime.int.test.ts`).
- Client: 24/24 unit, E2E hai client 11/11, UI Electron 19/19 (gồm 5 test bảo mật).
- Bundle Vercel (`.vercel/output/functions/api.func/index.mjs`) chạy qua launcher giả lập: `tests/deploy/smoke.mjs` đạt toàn bộ (đăng ký → kết bạn → Realtime → tin + xác nhận đã chuyển → Buzz). pg_cron đã tự chạy `app.purge()`.
- **Chưa** triển khai lên Vercel/Supabase cloud thật: cần tài khoản của chủ dự án (xem hướng dẫn triển khai).
