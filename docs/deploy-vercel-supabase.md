# Triển khai Zahu!Messenger lên Vercel + Supabase (gói miễn phí)

Hướng dẫn cho chủ dự án, làm lần lượt từ trên xuống. Kiến trúc và lý do chọn: [ADR 003](decisions/003-vercel-supabase.md).

```
 Ứng dụng Windows ──HTTPS──▶ Vercel (API: tài khoản, mã mời, OTP, danh bạ, Buzz)
        │                          │ SQL (pooler)
        │                          ▼
        └──WSS/HTTPS──▶ Supabase: Postgres + Realtime (tin nhắn, trạng thái) + Auth (thẻ vào Realtime)
```

Bạn cần: một tài khoản GitHub (repo `YahooRetro`), máy Windows đã cài Node 24 và Docker Desktop (Docker chỉ cần khi sao lưu và chạy test), và một hộp thư Gmail để gửi mã xác thực.

## 0. Chi phí và giới hạn của gói miễn phí

Cả hai gói đều **0 đồng** và không cần thẻ thanh toán. Các con số dưới đây lấy tại thời điểm viết; xem lại trang giá của [Supabase](https://supabase.com/pricing) và [Vercel](https://vercel.com/docs/plans/hobby) trước khi phát hành.

| Dịch vụ | Giới hạn đáng chú ý | Ảnh hưởng tới Zahu!Messenger |
|---|---|---|
| Supabase Free | DB 500 MB; khoảng 200 kết nối Realtime đồng thời; **project tự tạm dừng sau 7 ngày không ai dùng**; **không có bản sao lưu tải về được** | Đủ cho nhóm bạn dưới 100 người. Chạy sao lưu thủ công hằng tuần (§7). Nếu bị tạm dừng: Dashboard → **Restore project** |
| Vercel Hobby | Chỉ dùng **cá nhân, phi thương mại**; khoảng 1 triệu lượt gọi hàm/tháng | API chỉ được gọi khi đăng nhập, kết bạn, Buzz. Tin nhắn đi thẳng tới Supabase |
| Gmail SMTP | Khoảng 500 thư/ngày | Chỉ dùng cho mã OTP |
| Ảnh đại diện + ảnh trong chat | Lưu trong DB 500 MB (ảnh đại diện ≤ 200 KB/người; ảnh chat ≤ 400 KB/ảnh, tự xóa sau 30 ngày) | Khoảng 1.000 ảnh chat trong 30 ngày đã chiếm ~150–300 MB. Theo dõi dung lượng ở Supabase → **Reports → Database** |
| Cuộc gọi video/thoại | Hình/tiếng đi thẳng giữa hai máy (WebRTC); server chỉ chuyển vài chục tín hiệu mỗi cuộc gọi | Không tốn băng thông máy chủ. Dùng STUN công cộng của Google. Mạng chặn kết nối trực tiếp (một số mạng công ty, 4G NAT đối xứng) sẽ **không gọi được** nếu không có máy chủ TURN (thường mất phí) — thêm vào `iceServers` trong `app-config.json` |

## 1. Tạo project Supabase

1. Vào <https://supabase.com> → **Start your project** → đăng nhập bằng GitHub.
2. **New project**:
   - *Name:* `zahu-messenger`
   - *Database password:* bấm **Generate a password**, rồi **lưu vào trình quản lý mật khẩu** (dùng ở bước 1.4).
   - *Region:* **Southeast Asia (Singapore)**. Region này phải khớp với region của Vercel Function (mặc định `sin1`).
   - Bấm **Create new project** và chờ 1–2 phút.
3. **Lấy khóa API:** ⚙ **Project Settings → API Keys**. Ghi lại:
   - **Project URL** dạng `https://<project-ref>.supabase.co` (ở *Project Settings → Data API*, hoặc nút **Connect**);
   - **Publishable key** `sb_publishable_…`. Khóa này công khai: ứng dụng Windows nhận nó từ API;
   - **Secret key** `sb_secret_…`. ⚠️ **Tuyệt đối bí mật**: chỉ nhập vào Vercel và tệp `.env.production` trên máy bạn.
   (Project cũ chỉ có `anon` / `service_role` cũng dùng được: điền `anon` vào chỗ publishable, `service_role` vào chỗ secret.)
4. **Lấy chuỗi kết nối DB:** bấm **Connect** (trên cùng) → tab **Connection string**:
   - **Transaction pooler** (cổng **6543**): dùng cho **Vercel**;
   - **Session pooler** (cổng **5432**): dùng cho **máy của bạn** (CLI quản trị, sao lưu).
   Thay `[YOUR-PASSWORD]` bằng mật khẩu ở bước 2.
5. **Khóa đăng ký tự do vào Supabase Auth** (bắt buộc): **Authentication → Sign In / Providers**:
   - **tắt** *Allow new users to sign up*;
   - giữ **Email** ở trạng thái bật (API cần nó để tạo phiên; không có thư nào được gửi).
6. **Thời hạn token:** **Project Settings → JWT Keys** (hoặc *Authentication → Sessions*) → *Access token expiry* = **600** giây. Token ngắn giúp kênh Realtime đóng nhanh sau khi một phiên bị thu hồi.
7. **Chỉ cho phép kênh riêng tư:** **Realtime → Settings** → **tắt** *Allow public access* (nếu có mục này). Ứng dụng chỉ dùng kênh private nên không bị ảnh hưởng.

## 2. Tạo bảng, quyền và job dọn dữ liệu (migration)

**Không cần nối Supabase với GitHub.** Bảng, quyền và hàm được định nghĩa trong các tệp SQL ở `supabase/migrations/`. Supabase CLI đọc các tệp này trên máy bạn rồi chạy thẳng vào database của project. Chỉ Vercel mới cần nối GitHub (mục 4).

Chạy trong thư mục dự án trên máy bạn (PowerShell hoặc terminal của VS Code). Chọn **một** trong hai cách:

**Cách A: dùng chuỗi kết nối DB (đơn giản nhất, không cần đăng nhập CLI)**

```powershell
npx supabase@3.5.0 db push --remote="<chuỗi Session pooler, cổng 5432, ở bước 1.4>"
```

Nếu mật khẩu DB có ký tự đặc biệt (`@ # / : ? %`…), phải mã hóa URL các ký tự đó trong chuỗi (vd `@` → `%40`). Cũng có thể đặt lại mật khẩu chỉ gồm chữ và số: **Project Settings → Database → Reset database password**.

**Cách B: đăng nhập CLI rồi liên kết project**

```powershell
npx supabase@3.5.0 login                                 # mở trình duyệt để đăng nhập
npx supabase@3.5.0 link --project-ref <project-ref>      # hỏi mật khẩu DB ở bước 1.2
npm run db:push                                          # = supabase db push --remote, áp dụng supabase/migrations/*.sql
```

Nếu trình duyệt báo *"Unable to create CLI sign-in"*: tạo token ở **ảnh đại diện → Account preferences → Access Tokens → Generate new token**, rồi chạy `npx supabase@3.5.0 login --token <token>` (hoặc dùng cách A).

Khi CLI hỏi xác nhận, gõ `Y`. Lệnh áp dụng 2 migration: `20261208000001_app_schema.sql` và `20261208000002_realtime_rpc.sql`.

Kiểm tra: Dashboard → **Table Editor** → bấm ô **schema public** ở góc trên bên trái và đổi sang **`app`**. Bạn phải thấy 20 bảng `users`, `messages`… (schema `public` để trống là đúng). Chắc chắn hơn: `npx supabase@3.5.0 migration list --remote` phải hiện cả 2 migration ở cột *remote*. Mục **Integrations → Cron** có job `zahu-purge` chạy mỗi 15 phút.
Nếu `db:push` báo lỗi ở dòng `CREATE EXTENSION pg_cron`: bật **Integrations → Cron** trong Dashboard rồi chạy lại `npm run db:push`.

## 3. Hộp thư gửi mã OTP (Gmail)

1. Bật xác minh 2 bước cho tài khoản Gmail dùng để gửi.
2. <https://myaccount.google.com/apppasswords> → tạo **App password** tên `Zahu` → ghi lại 16 ký tự.
   Nếu Google báo *"The setting you are looking for is not available for your account"*:
   - xác minh 2 bước chưa bật, hoặc chỉ dùng khóa bảo mật/passkey → thêm cách xác minh bằng **điện thoại** hoặc **Authenticator**;
   - tài khoản bật Advanced Protection, hoặc là tài khoản công ty/trường học → dùng một Gmail cá nhân khác, hoặc dùng Brevo bên dưới.
3. Cấu hình gửi thư (dùng ở bước 4): `YC_SMTP_HOST=smtp.gmail.com`, `YC_SMTP_PORT=465`, `YC_SMTP_SECURE=1`, `YC_SMTP_USER=<gmail>`, `YC_SMTP_PASS=<app password>`, `YC_SMTP_FROM=Zahu!Messenger <gmail>`.

**Thay thế nếu không tạo được App password: Brevo** (gói miễn phí khoảng 300 thư/ngày, không cần tên miền riêng; xem lại giới hạn trên trang giá của Brevo):
1. Đăng ký ở <https://www.brevo.com> → **Senders, Domains & Dedicated IPs → Senders** → thêm và xác minh địa chỉ email gửi.
2. **SMTP & API → SMTP** → ghi lại *SMTP login* và tạo *SMTP key*.
3. Cấu hình: `YC_SMTP_HOST=smtp-relay.brevo.com`, `YC_SMTP_PORT=587`, `YC_SMTP_SECURE=0` (máy chủ tự nâng lên TLS bằng STARTTLS), `YC_SMTP_USER=<SMTP login>`, `YC_SMTP_PASS=<SMTP key>`, `YC_SMTP_FROM=Zahu!Messenger <email đã xác minh>`.

SMS **chưa tích hợp nhà cung cấp thật**. Với `YC_SMS_PROVIDER=fake`, mã chỉ được lưu trong DB, và quản trị viên xem bằng `npm run cli:prod -- sms-outbox`. Hãy bảo người dùng đăng ký bằng **email**.

## 4. Triển khai API lên Vercel

Vercel build từ GitHub, nên nhánh `vercel-host` phải được đẩy lên repo trước (`git push -u origin vercel-host`). Nếu repo đang **công khai**, hãy kiểm tra rằng không có tệp `.env*` nào bị commit (`.gitignore` đã chặn sẵn).

1. Vào <https://vercel.com> → đăng nhập bằng GitHub → **Add New… → Project** → **Import** repo `YahooRetro`.
2. Màn hình cấu hình:
   - *Framework Preset:* **Other**;
   - *Root Directory:* để trống (gốc repo). Lệnh cài và build đã nằm trong `vercel.json`;
   - **Environment Variables**: thêm từng dòng dưới đây (mục *Production*):

| Tên | Giá trị |
|---|---|
| `YC_DATABASE_URL` | chuỗi **Transaction pooler** (cổng 6543) ở bước 1.4 |
| `YC_SUPABASE_URL` | `https://<project-ref>.supabase.co` |
| `YC_SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_…` |
| `YC_SUPABASE_SECRET_KEY` | `sb_secret_…` |
| `YC_OTP_SECRET` | 64 ký tự hex ngẫu nhiên: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `YC_SMTP_HOST`, `YC_SMTP_PORT`, `YC_SMTP_SECURE`, `YC_SMTP_USER`, `YC_SMTP_PASS`, `YC_SMTP_FROM` | theo bước 3 |
| `YC_SMS_PROVIDER` | `fake` |
| `YC_DB_POOL_MAX` | `3` |
| `YC_DATABASE_CA_CERT` | *(tùy chọn, nên có)* nội dung tệp CA tải ở Supabase → **Database → Settings → SSL Configuration → Download certificate**, mỗi lần xuống dòng thay bằng `\n` |

3. Bấm **Deploy**. Xong, mở `https://<tên-project>.vercel.app/healthz`. Kết quả đúng dạng `{"ok":true,"lastPurge":{…}}`.
4. **Production Branch:** *Settings → Git → Production Branch* = `vercel-host` (hoặc gộp nhánh này vào `main`).
5. Nếu build báo lỗi về region: xóa biến hoặc đặt `YC_VERCEL_REGION` thành region mà gói của bạn cho phép (vd `iad1`), rồi deploy lại. Function ở xa DB sẽ chậm hơn một chút nhưng vẫn chạy đúng.

> Cách khác, không cần GitHub: `npm run build:vercel` rồi `npx vercel deploy --prebuilt --prod` (cần `npx vercel login` và khai báo biến môi trường như trên trong project Vercel).

## 5. Quản trị: tạo mã mời

Trên máy bạn, tạo tệp `.env.production` ở gốc dự án theo mẫu `.env.example`. Dùng chuỗi **Session pooler** (cổng 5432) cho `YC_DATABASE_URL`, và đặt thêm `YC_BACKUP_KEY` (64 hex, cất riêng ở trình quản lý mật khẩu). **Không commit tệp này.**

```powershell
npm run cli:prod -- invite create --note "Mời Lan"     # in ra mã mời, chỉ hiện một lần
npm run cli:prod -- invite list
npm run cli:prod -- user disable <nick>                # khóa tài khoản + thu hồi mọi phiên ngay
npm run cli:prod -- sms-outbox                         # xem mã OTP SMS giả lập
```

## 6. Đóng gói ứng dụng Windows trỏ tới máy chủ thật

1. Sửa [apps/windows/app-config.json](../apps/windows/app-config.json): `"apiBase": "https://<tên-project>.vercel.app"`.
2. `npm run client:dist` → bộ cài nằm ở `apps/windows/dist/ZahuMessenger Setup 0.1.0.exe`.
3. Kiểm tra nhanh trọn luồng (2 tài khoản thử, kênh SMS giả lập):
   ```powershell
   $env:YC_DATABASE_URL = "<chuỗi Session pooler>"
   npm run smoke -- https://<tên-project>.vercel.app <mã-mời-1> <mã-mời-2>
   ```
   Kết quả đúng có dòng `SMOKE OK`. Sau đó khóa 2 tài khoản `smokeA_…` và `smokeB_…` bằng `user disable`.

## 7. Vận hành định kỳ

- **Sao lưu hằng tuần** (gói Free không có bản sao lưu tải về được): `npm run cli:prod -- backup create`. Lệnh này cần Docker Desktop đang chạy, hoặc PostgreSQL 17 client đã cài. Bản sao lưu được mã hóa AES-256-GCM, lưu ở `backups/`, và tự xóa bản cũ hơn 7 ngày. Hãy chép thêm một bản ra nơi khác.
- **Khôi phục:** `npm run cli:prod -- backup restore backups/yc-….dump.enc --target-url "<chuỗi Session pooler>"` rồi `npm run cli:prod -- purge`.
- **Theo dõi:** `/healthz` (`lastPurge.ok` phải là `true` và cập nhật trong vòng 15 phút); Vercel → **Logs**; Supabase → **Reports**.
- **Tránh bị tạm dừng:** chỉ cần có người dùng app trong 7 ngày. Nếu project đã tạm dừng: Dashboard → **Restore project** (dữ liệu vẫn còn).
- **Cập nhật:** đẩy commit lên nhánh production thì Vercel tự build lại. Migration mới chạy bằng `npm run db:push`.
- **Bản cập nhật 2026-12-09 (avatar, kiểu chữ, ảnh, gọi video):** chạy `npm run db:push` (áp dụng `20261209000001_avatar_image_style_call.sql`) **trước**, rồi đẩy code để Vercel build lại API, rồi build lại bộ cài Windows (`npm run client:dist`) và phát cho mọi người. Client cũ vẫn nhắn tin được với máy chủ mới, nhưng không thấy ảnh/kiểu chữ.

## 8. Xử lý sự cố

| Triệu chứng | Nguyên nhân thường gặp |
|---|---|
| Build báo `npm error No workspaces found: --workspace=services/api` | *Root Directory* đang trỏ vào thư mục con → **Settings → Build and Deployment**: để trống *Root Directory*, tắt mọi *Override* của Install/Build/Output, rồi **Redeploy** |
| `/healthz` trả 500, log có `Missing env …` | Thiếu biến môi trường trên Vercel → thêm biến rồi **Redeploy** |
| App báo "Không kết nối được máy chủ" | Sai `apiBase` trong `app-config.json`, hoặc Supabase đang tạm dừng |
| Đăng nhập được nhưng danh bạ báo "đang kết nối lại…" mãi | Supabase Auth đang bật *Allow new users to sign up* hoặc tắt Email provider; secret key sai; chưa chạy `db:push` |
| Không nhận được email OTP | Sai App password Gmail; xem Vercel → Logs |
| Log có `self-signed certificate in certificate chain` | `YC_DATABASE_CA_CERT` sai định dạng → xóa biến (vẫn mã hóa nhưng không kiểm chứng chứng chỉ) hoặc dán lại với `\n` |
