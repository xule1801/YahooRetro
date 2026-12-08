# Sổ tay vận hành — Zahu!Messenger (Vercel + Supabase)

Dành cho người vận hành. Mọi lệnh chạy từ thư mục gốc của repo. Các bước triển khai lần đầu nằm ở [deploy-vercel-supabase.md](deploy-vercel-supabase.md); tài liệu này lo phần vận hành hằng ngày.

## 1. Thành phần

```
Client Windows (Electron) ──HTTPS──▶ Vercel Function (API Fastify) ──SQL (pooler)──▶ Supabase Postgres (schema app)
        │                                                                              ▲  pg_cron: app.purge() mỗi 15 phút
        └──WSS/HTTPS (supabase-js)──▶ Supabase Realtime (kênh private, RLS) + RPC yc_* ─┘
```

| Thành phần | Vị trí | Ghi chú |
|---|---|---|
| API | Vercel (`services/api`, đóng gói bởi `npm run build:vercel`) | Đăng ký, mã mời, nick, bạn bè, nhóm, Buzz, cấp phiên Realtime. Không giữ trạng thái; Vercel tự chạy nhiều bản |
| Database | Supabase Postgres (`supabase/migrations`) | Schema `app` không công khai qua PostgREST; client chỉ gọi 4 RPC `yc_*` |
| Realtime | Supabase Realtime | Tin nhắn, xác nhận đã chuyển, Buzz, sự kiện danh bạ (Broadcast); trạng thái (Presence). Quyền: RLS trên `realtime.messages` |
| Auth | Supabase Auth | Chỉ là "thẻ vào" Realtime/RPC. User ẩn cùng id, email `<id>@users.zahu.invalid`; **tắt đăng ký tự do** |
| Email | SMTP (vd Gmail App Password) | Chỉ gửi OTP |

## 2. Môi trường

| Môi trường | Ở đâu | Cấu hình |
|---|---|---|
| Thật | Vercel + Supabase cloud | Biến môi trường trên Vercel; máy quản trị dùng `.env.production` |
| Dev/test | Máy Windows: `npm run supabase:start` (Docker) | `.env.test` (test **xóa dữ liệu**), `.env.local` (API dev) |

Các tệp `.env*` chứa bí mật: **đã nằm trong `.gitignore`, không commit, không gửi qua chat/email.**

## 3. Biến môi trường của API

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `YC_DATABASE_URL` | — (bắt buộc) | Postgres Supabase. Vercel: *Transaction pooler* (6543). Máy quản trị: *Session pooler* (5432) |
| `YC_DATABASE_CA_CERT` | (không đặt) | PEM CA của Supabase → kiểm tra chứng chỉ đầy đủ. Không đặt: vẫn TLS nhưng không kiểm chứng chứng chỉ |
| `YC_DB_POOL_MAX` | 5 | Số kết nối mỗi bản API (Vercel: 3) |
| `YC_SUPABASE_URL` / `YC_SUPABASE_PUBLISHABLE_KEY` / `YC_SUPABASE_SECRET_KEY` | — (bắt buộc) | Khóa publishable được trả cho client; khóa secret **chỉ ở server** |
| `YC_SUPABASE_AUTH_EMAIL_DOMAIN` | `users.zahu.invalid` | Đuôi email nội bộ của user Auth ẩn |
| `YC_OTP_SECRET` | — (bắt buộc) | Khóa HMAC băm OTP (64 hex) |
| `YC_SMTP_HOST/PORT/USER/PASS/FROM/SECURE` | Mailpit local `127.0.0.1:54325` | SMTP gửi OTP |
| `YC_SMS_PROVIDER` | `fake` | Chưa tích hợp nhà cung cấp thật; `fake` lưu SMS vào `app.fake_sms_outbox` |
| `YC_BACKUP_KEY` / `YC_BACKUP_DIR` / `YC_BACKUP_RETENTION_DAYS` | — / `backups/` / 7 | Chỉ ở máy quản trị |
| `YC_INVITE_DEFAULT_DAYS`, `YC_NICK_HOLD_DAYS`, `YC_BUZZ_TTL_SEC`, `YC_BUZZ_PAIR_INTERVAL_SEC`, `YC_OTP_*`, `YC_LOGIN_MAX_FAILS_*`, `YC_SESSION_TTL_DAYS` | xem `packages/contracts` | Mặc định người dùng đã duyệt ngày 2026-11-19 |
| `YC_VERCEL_REGION` / `YC_VERCEL_NODE_RUNTIME` | `sin1` / `nodejs22.x` | Chỉ dùng lúc build cho Vercel |

Tham số trong DB (`app.settings`): `message_ttl_days` = 30, `presence_timeout_sec` = 60, `message_max_chars` = 4000. Đổi bằng `UPDATE app.settings SET value='…' WHERE key='…'`. Thiếu dòng nào thì DB tự dùng mặc định đã duyệt.

## 4. Lệnh quản trị (CLI trên máy quản trị)

Hệ thống **không có giao diện quản trị qua mạng**. Người vận hành là người giữ `.env.production` (chuỗi kết nối DB và khóa secret) và tài khoản Supabase/Vercel. Hãy bật **xác thực 2 bước** cho tài khoản GitHub, Supabase và Vercel.

| Việc | Lệnh |
|---|---|
| Tạo mã mời (hiện mã đúng một lần) | `npm run cli:prod -- invite create [--uses N] [--days D] [--note "..."]` |
| Liệt kê / thu hồi mã mời | `npm run cli:prod -- invite list` / `invite revoke <inviteId>` |
| Khóa / mở khóa tài khoản | `npm run cli:prod -- user disable <nick>` (thu hồi mọi phiên, mất quyền Realtime ngay) / `user enable <nick>` |
| Chạy job xóa ngay | `npm run cli:prod -- purge` |
| Sao lưu / khôi phục | mục 8 |
| Xem SMS giả lập | `npm run cli:prod -- sms-outbox` |

Gửi mã mời cho người được mời qua kênh riêng. **Hệ thống không tự gửi mã mời.**

## 5. Triển khai và cập nhật

- Lần đầu: [deploy-vercel-supabase.md](deploy-vercel-supabase.md).
- Cập nhật API: đẩy commit lên nhánh production → Vercel tự build và deploy. **Rollback:** Vercel → *Deployments* → bản cũ → **Promote to Production**.
- Migration mới: `npm run db:push`. Migration chỉ đi tiến; muốn quay lại thì **khôi phục backup** (mục 8). Luôn `backup create` trước khi đẩy migration.
- Client: sửa `apps/windows/app-config.json` (`apiBase`), `npm run client:dist`, phát bản cài mới. Client từ chối `http://` tới máy không phải localhost.

## 6. Đổi secret

| Secret | Cách đổi | Ảnh hưởng |
|---|---|---|
| Secret key Supabase | Supabase → API Keys → tạo khóa mới, thay biến trên Vercel + `.env.production`, Redeploy, rồi xóa khóa cũ | Không gián đoạn nếu làm đúng thứ tự |
| Mật khẩu DB | Supabase → Database → *Reset database password*; cập nhật `YC_DATABASE_URL` ở Vercel + `.env.production`, Redeploy | Gián đoạn ngắn |
| `YC_OTP_SECRET` | Thay biến trên Vercel, Redeploy | Các OTP đang chờ nhập bị vô hiệu |
| `YC_BACKUP_KEY` | Tạo khóa mới cho bản sao lưu mới. **Giữ khóa cũ ít nhất 7 ngày** | Không gián đoạn |
| Phiên người dùng bị lộ | `user disable <nick>` rồi `enable` | Người dùng phải đăng nhập lại |

## 7. Giám sát

- `GET https://<api>/healthz` → `{ ok, lastPurge: {ran_at, ok} }`. **Cảnh báo khi:** không phản hồi; `lastPurge.ok=false`; `lastPurge.ran_at` cũ hơn 1 giờ (pg_cron không chạy hoặc project bị tạm dừng).
- Log API: Vercel → *Logs*. API **không ghi body request**, che `Authorization`, không ghi OTP, mật khẩu hay nội dung tin nhắn.
- Supabase → *Reports* (DB, Realtime) và *Logs*. Lịch sử job xóa: `SELECT * FROM app.job_runs ORDER BY id DESC LIMIT 20;` · `SELECT * FROM cron.job_run_details ORDER BY start_time DESC LIMIT 10;`
- Theo dõi hạn mức gói Free (dung lượng DB, số kết nối Realtime) trong Supabase → *Usage*.

## 8. Sao lưu và khôi phục

**Chính sách đã duyệt:** bản sao lưu tồn tại tối đa 7 ngày; tin hết hạn **không bao giờ** được phục vụ lại sau khôi phục. Gói Supabase Free **không có bản sao lưu tải về được**, nên việc sao lưu do người vận hành tự chạy.

- `npm run cli:prod -- backup create`: `pg_dump` **schema `app`** (toàn bộ dữ liệu ứng dụng; user Auth ẩn tự tạo lại khi cần), mã hóa **AES-256-GCM** bằng `YC_BACKUP_KEY` (`backups/yc-<thời điểm>.dump.enc`), rồi xóa bản cũ hơn 7 ngày. Cần **Docker Desktop** (chạy `pg_dump` trong container `postgres:17-alpine`) hoặc PostgreSQL 17 client (`YC_PG_BIN`).
- Lịch: Windows Task Scheduler hằng ngày hoặc hằng tuần. Nếu chép ra nơi khác, nơi đó phải tự xóa sau 7 ngày.

**Khôi phục** (đã thử tự động trong `services/api/test/backup.test.ts`):

1. DB đích phải có đủ migration (project Supabase cũ, hoặc project mới đã `db:push`).
2. `npm run cli:prod -- backup restore backups/yc-XXXX.dump.enc --target-url "<chuỗi Session pooler của DB đích>"`. Dữ liệu schema `app` ở đích bị **thay thế** trong một giao dịch.
3. **Bắt buộc:** `npm run cli:prod -- purge` trên DB đích. Kể cả khi quên bước này, `yc_history` vẫn không trả tin quá 30 ngày vì lọc ở lớp đọc.
4. Nếu đổi sang project mới: cập nhật biến trên Vercel, Redeploy. Client không cần build lại (chỉ phụ thuộc địa chỉ API).

## 9. Xử lý sự cố

| Triệu chứng | Kiểm tra | Xử lý |
|---|---|---|
| Client báo "Không kết nối được máy chủ" | `/healthz`; Supabase có đang *Paused*? | Restore project; xem Vercel Logs |
| Danh bạ báo "đang kết nối lại…" | Supabase → Realtime Logs; Auth có tắt Email provider? | Xem [deploy §8](deploy-vercel-supabase.md#8-xử-lý-sự-cố). Client tự kết nối lại và gửi lại tin chưa có ack (không tạo bản trùng nhờ `originId`) |
| Buzz luôn báo "không thể nhận" | `SELECT * FROM app.presence` | Client người nhận phải gửi nhịp tim (~25 giây); quá 60 giây coi như offline |
| Không nhận được OTP email | Vercel Logs; Gmail App Password | OTP bị giới hạn 5 lần/giờ/địa chỉ |
| `lastPurge.ok=false` | `SELECT error FROM app.job_runs ORDER BY id DESC LIMIT 1` | Sửa nguyên nhân rồi `npm run cli:prod -- purge` |
| Nghi lộ tài khoản | — | `user disable <nick>`; đổi secret liên quan (mục 6) |
| Nghi lộ `.env.production` hoặc secret key | — | Đổi **toàn bộ** secret (mục 6); thu hồi mọi phiên: `UPDATE app.sessions SET revoked_at=now() WHERE revoked_at IS NULL` |

## 10. Quyền riêng tư, nội dung và giới hạn đã biết

- **Ai đọc được nội dung chat:** người có quyền vào project Supabase, có chuỗi kết nối DB, hoặc giữ backup kèm khóa. Nhà cung cấp hạ tầng (Supabase, Vercel) về kỹ thuật có thể truy cập dữ liệu. **Không có mã hóa đầu cuối (E2EE).** Mã hóa chỉ ở đường truyền (TLS), ở ổ đĩa của nhà cung cấp và ở bản backup.
- **Thời hạn:** tin bị ẩn khỏi `yc_history` đúng 30 ngày sau khi server nhận, kể cả tin chưa được nhận. Xóa vật lý chạy mỗi 15 phút (pg_cron). Bản ghi trong `realtime.messages` (hàng đợi phát realtime) do Supabase tự dọn sau vài ngày. Client chỉ giữ tin trong bộ nhớ và xóa tin hết hạn mỗi phút.
- **Ẩn:** không presence, không receipt, Buzz trả cùng phản hồi như offline. Phân tích lưu lượng mạng vẫn có thể suy ra thời điểm kết nối.
- **Thu hồi phiên:** RPC và lần vào kênh mới bị chặn ngay. Một client **bị sửa đổi** có thể vẫn nghe kênh đã mở thêm tối đa khoảng 10 phút (thời hạn JWT).
- **Giới hạn gói Free:** xem [deploy §0](deploy-vercel-supabase.md#0-chi-phí-và-giới-hạn-của-gói-miễn-phí). Mỗi kết nối Realtime vào được tối đa khoảng 100 kênh (≈ 98 bạn bè/người).
- **Chưa có:** xóa tài khoản (cần chốt chính sách), nhà cung cấp SMS thật, chat nhóm, gọi thoại, gửi tệp, macOS/mobile (ngoài phạm vi MVP).
