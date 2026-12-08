# Kế hoạch kỹ thuật của repo (cập nhật 2026-12-08: Vercel + Supabase)

Bổ sung cho `Hướng dẫn/ke-hoach-trien-khai-chat-ott.md`. Lý do đổi kiến trúc: [ADR 003](decisions/003-vercel-supabase.md). Kiến trúc Prosody trước đây: ADR 001/002 và lịch sử git của nhánh `main`.

## Kiến trúc chốt

```
 Electron client ──REST/HTTPS──▶ Vercel Function: services/api (Fastify, Node, TS) ──SQL (pooler)──▶ Supabase Postgres
        │                                                                                              ▲   │ realtime.send
        └──WSS/HTTPS (supabase-js) ──▶ Supabase Realtime (Broadcast + Presence, kênh private, RLS) ◀──────┘   │
                                  └──▶ Supabase PostgREST: RPC yc_* (SECURITY DEFINER) ─────────────────────┘
```

- **Một database** (Supabase Postgres): schema `app` (không công khai qua PostgREST) + 4 hàm RPC ở `public`. Một bản sao lưu, một job xóa (pg_cron).
- **Mọi quy tắc nghiệp vụ nằm trong DB/API.** Client chỉ có: REST của API (Bearer token phiên app) và RPC/Realtime của Supabase (JWT Supabase Auth do API cấp).
  - RPC `yc_send_message` (chỉ bạn bè, chống trùng theo `originId`, trả ack "đã lưu" kèm giờ server), `yc_history` (lọc hạn 30 ngày ở lớp đọc), `yc_ack_delivered` (receipt), `yc_heartbeat` (nhịp tim cho Buzz).
  - Kênh `user:<id>`: chỉ chủ nhân đọc, chỉ server phát (`message`, `receipt`, `buzz`, `event`).
  - Kênh `presence:<id>`: chủ nhân track; chỉ bạn bè nghe. Ẩn = không track.
- **Xác thực realtime:** `POST /v1/realtime/session` → phiên Supabase Auth của user ẩn cùng id; `app.uid()` đối chiếu phiên đó với phiên app ở mỗi RPC / lần vào kênh.
- **Sự kiện API → client:** `app.notify()` (gọi `realtime.send`) trong cùng giao dịch nghiệp vụ, phát khi commit. Không lưu, không xếp hàng; client luôn gọi lại REST khi đăng nhập.
- **Quản trị:** chỉ qua CLI trên máy quản trị (`npm run cli:prod`), nối thẳng DB bằng chuỗi kết nối bí mật. Không có endpoint quản trị qua mạng.

## Cấu trúc tệp

| Đường dẫn | Nội dung |
|---|---|
| `package.json` | npm workspaces, lệnh gốc |
| `vercel.json` | Lệnh cài/build cho Vercel (chỉ cài workspace API + contracts) |
| `supabase/config.jsonc` | Cấu hình Supabase local (tắt đăng ký Auth, JWT 10 phút, Mailpit SMTP 54325) |
| `supabase/migrations/` | `…01_app_schema.sql` (bảng), `…02_realtime_rpc.sql` (app.uid, RLS Realtime, RPC, purge + pg_cron) |
| `packages/contracts/` | Mã lỗi, hằng số cấu hình, kiểu sự kiện, smiley (JS + `.d.ts`), dùng chung |
| `services/api/src/` | `app.ts`, `deps.ts`, `server.ts` (Node), `vercel.ts` (Vercel Function), `config.ts`, `db.ts`, `realtime.ts`, `supabase-auth.ts`, `password.ts`, `modules/{accounts,invites,social}.ts`, `jobs/purge.ts`, `cli.ts`, `backup.ts` |
| `services/api/scripts/build-vercel.mjs` | esbuild → `.vercel/output` (Build Output API v3) |
| `services/api/test/` | Vitest: unit + tích hợp với Supabase local thật (`realtime.int.test.ts`) |
| `apps/windows/` | Electron: `main/` (cửa sổ, IPC), `renderer/` (giao diện), `core/` (ChatCore dùng supabase-js; logic thuần test bằng Node) |
| `tests/load/`, `tests/deploy/` | Thử tải; smoke test bản đã triển khai |
| `docs/` | ADR, contracts, triển khai, vận hành, kết quả kiểm thử |

## Lệnh

| Mục đích | Lệnh |
|---|---|
| Cài | `npm install` |
| Supabase local (Docker) | `npm run supabase:start` / `npm run supabase:stop` / `npm run db:reset` |
| Đẩy migration lên cloud | `npm run db:push` (sau `supabase link`) |
| Chạy API (Node) | `npm run api` (đọc `.env.local`) |
| Đóng gói cho Vercel | `npm run build:vercel` |
| Test | `npm test`, `npm run test:e2e`, `npm run test:ui` (đọc `.env.test`, chỉ chạy với Supabase local) |
| Typecheck | `npm run typecheck` |
| Client dev / đóng gói | `npm run client` / `npm run client:dist` |
| Quản trị hệ thống thật | `npm run cli:prod -- <lệnh>` (đọc `.env.production`) |

TypeScript của API chạy trực tiếp bằng **type stripping của Node 24** khi dev/test; bản Vercel được esbuild gói thành một tệp ESM. Client Electron viết JS thuần.
