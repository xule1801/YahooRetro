# Zahu!Messenger — MVP

Ứng dụng chat riêng cho nhóm bạn cũ (dưới 100 người) mang phong cách ứng dụng chat cổ điển những năm 2000: cửa sổ danh bạ và cửa sổ chat riêng, tông tím, smiley vàng động, **BUZZ!** rung cửa sổ. Windows trước; máy chủ chạy trên Vercel + Supabase (gói miễn phí).

> Zahu!Messenger **không** liên quan và không phải sản phẩm của Yahoo, không dùng tài sản của Yahoo. Tên gần "Yahoo! Messenger" nên cần đánh giá rủi ro nhãn hiệu trước khi phát hành công khai — xem [docs/licenses.md](docs/licenses.md).

## Tính năng (MVP)

- Đăng ký **chỉ bằng mã mời** do quản trị viên cấp, xác minh qua email hoặc số điện thoại (OTP), đặt nick duy nhất. Đổi nick được mà không mất bạn bè hay lịch sử; nick cũ được giữ 30 ngày.
- Kết bạn bằng nick chính xác (mời/chấp nhận/từ chối/hủy), xóa bạn, chặn. Tự tạo nhóm danh bạ.
- Trạng thái Online / Bận / Vắng mặt / **Ẩn** (bạn bè thấy Offline; kiểm soát ở phía server), kèm dòng trạng thái.
- Chat 1-1, lưu tin khi người nhận offline, xác nhận "đã gửi/đã chuyển", gửi lại không tạo bản trùng.
- **Tin tự xóa sau 30 ngày** kể từ khi server nhận (kể cả tin chưa đọc). Backup mã hóa, giữ tối đa 7 ngày.
- **Tin nhắn hoặc BUZZ! đến khi chưa mở cửa sổ chat → cửa sổ chat tự bật lên** (Buzz thì bật lên và rung), nổi trên cùng nhưng không chiếm bàn phím. Cửa sổ đang mở thì rung khi Buzz; đang thu nhỏ thì chỉ thông báo; không xếp hàng; không Buzz được người Offline/Ẩn; giới hạn 1 lần/10 giây.
- 12 smiley vàng động tự vẽ, có chế độ giảm chuyển động.

Ngoài phạm vi MVP: chat nhóm, gọi thoại/video, gửi tệp/ảnh, Audibles, macOS/mobile, đăng nhập Facebook/Zalo.

## Điện thoại Android & iPhone

Bản di động (`apps/mobile`, Capacitor) dùng chung lõi chat và giao diện với bản Windows. Tệp cài Android: `npm run mobile:apk` → `apps/mobile/release/ZahuMessenger-<phiên bản>.apk`; tệp iPhone (.ipa) build bằng GitHub Actions rồi cài qua Sideloadly/AltStore. Hướng dẫn cài và build: [docs/mobile.md](docs/mobile.md).

## Triển khai (Vercel + Supabase, gói miễn phí)

API chạy trên **Vercel**; cơ sở dữ liệu, realtime (tin nhắn, trạng thái, Buzz) và xác thực realtime chạy trên **Supabase**. Không cần tự quản lý máy chủ. Hướng dẫn từng bước: [docs/deploy-vercel-supabase.md](docs/deploy-vercel-supabase.md). Lý do và cách hoạt động: [ADR 003](docs/decisions/003-vercel-supabase.md).

## Chạy thử trên máy (Windows)

Cần Node.js ≥ 24 và Docker Desktop (để chạy Supabase local).

```bash
npm install
npm run supabase:start                   # Supabase local (Postgres + Auth + Realtime + Mailpit) — lần đầu tải image khá lâu
cp .env.test.example .env.test           # điền 2 khóa từ: npx supabase status
cp .env.test .env.local                  # API dev dùng chung Supabase local
npm run api                              # terminal 1 — API tại http://127.0.0.1:8090
npm run cli -- invite create             # lấy mã mời
npm run client                           # terminal 2 — mở ứng dụng
```

OTP email xem tại http://127.0.0.1:54324 (Mailpit của Supabase). OTP SMS giả lập xem bằng `npm run cli -- sms-outbox`.
⚠️ Supabase local **cũng là môi trường test**: chạy `npm test` sẽ xóa dữ liệu ở đây. Muốn dùng thử lâu dài thì dùng Supabase cloud.

Bản cài Windows: sửa `apps/windows/app-config.json` (địa chỉ API) rồi `npm run client:dist` → `apps/windows/dist/ZahuMessenger Setup 0.1.0.exe` (chưa ký số).

## Kiểm thử

Test chạy trên **Supabase local** (`.env.test`) và **từ chối chạy** nếu `YC_DATABASE_URL` không trỏ vào máy local.

```bash
npm test                                   # contracts + API (gồm tích hợp Realtime/RLS thật) + lõi client
npm run test:e2e                           # hai client đi trọn luồng trên Supabase thật
npm run test:ui                            # điều khiển ứng dụng Electron thật
npm run build:vercel                       # đóng gói API thành Vercel Function (.vercel/output)
npm run load                               # thử tải 100 tài khoản / 30 kết nối / 2 bản API
```

Kết quả lần chạy cuối: [docs/test-results/README.md](docs/test-results/README.md).

## Cấu trúc

| Thư mục | Nội dung |
|---|---|
| `apps/windows/` | Client Electron: `main/` (cửa sổ, IPC, Buzz), `core/` (logic phiên, test bằng Node), `renderer/` (giao diện) |
| `apps/mobile/` | App Android/iPhone (Capacitor): `src/` (vỏ app thay main process), `android/`, `ios/`, `scripts/build-apk.mjs` |
| `services/api/` | API Fastify (chạy như Vercel Function hoặc tiến trình Node) + CLI quản trị + backup; `scripts/build-vercel.mjs` đóng gói |
| `supabase/` | Cấu hình Supabase local + migration SQL: schema `app`, RPC tin nhắn, quyền Realtime (RLS), job xóa pg_cron |
| `packages/contracts/` | Mã lỗi, hằng số, smiley dùng chung |
| `tests/load/`, `tests/deploy/` | Thử tải; kiểm tra nhanh bản đã triển khai (smoke) |
| `spike/` | Spike Cổng 1 (lưu lại làm bằng chứng, không dùng ở môi trường thật) |
| `docs/` | Quyết định kỹ thuật, contracts, vận hành, bảo mật, giấy phép, kết quả test, ảnh chụp màn hình |

## Tài liệu

- [Triển khai Vercel + Supabase](docs/deploy-vercel-supabase.md) · [Sổ tay vận hành](docs/operations.md): mã mời, đổi secret, giám sát, backup/khôi phục, sự cố, quyền truy cập nội dung.
- [Contracts API/Realtime](docs/contracts.md) · [Kế hoạch kỹ thuật](docs/technical-plan.md) · [ADR 003 Vercel + Supabase](docs/decisions/003-vercel-supabase.md) · (lịch sử: [ADR 001](docs/decisions/001-chat-platform.md), [ADR 002](docs/decisions/002-stack-and-cost.md), [triển khai Oracle](docs/deploy-oracle.md))
- [Rà soát bảo mật (tự rà soát)](docs/security-review.md) · [Giấy phép](docs/licenses.md) · [Tiến độ và các quyết định](docs/progress.md)
