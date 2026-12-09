# Sổ tiến độ — kế hoạch `Hướng dẫn/ke-hoach-trien-khai-chat-ott.md`

Spec: `Hướng dẫn/thiet-ke-chat-ott-hoai-niem.md`. Kế hoạch kỹ thuật của repo: `docs/technical-plan.md`.

## Phê duyệt của người dùng (2026-11-19)
- Nền tảng **Prosody 13**; stack **Electron + Node 24/TypeScript (Fastify) + PostgreSQL 17**; agent được phép chạy Docker cục bộ.
- Chấp nhận mọi mặc định đề xuất: mã mời 1 lượt/7 ngày; nick 3–32 ký tự, giữ nick cũ 30 ngày; Buzz 1 lần/10 giây, TTL 5 giây; 12 smiley; status 140 ký tự; email trước, SMS dùng giả lập.
- Yêu cầu "tự động tiếp tục đến khi hoàn thành bàn giao sản phẩm cuối cùng".

## Cổng 1 — Tác vụ 1: complete
Bảng so sánh có nguồn (ADR 001), spike Prosody đạt 6/6 (2 điểm đạt sau khi sửa), stack và OTP (ADR 002), contracts.

## Cổng 2
- **Tác vụ 2** (tài khoản, mã mời, OTP, nick, khôi phục): complete. `accounts.test.ts` 19/19.
- **Tác vụ 3** (bạn bè, nhóm, chặn, trạng thái): complete. `social.test.ts` + `xmpp.int.test.ts`.
- **Tác vụ 4** (Buzz, smiley): complete. API + Prosody + UI (rung, thu nhỏ, giảm chuyển động).
- **Tác vụ 5** (chat, hết hạn, backup/khôi phục): complete. MAM lọc ở lớp đọc, purge, `backup.test.ts`.
- **Tác vụ 6** (client Windows): complete. E2E hai client 11/11, UI 10/10 trên cả bản dev lẫn exe đã đóng gói.

## Cổng 3 — Tác vụ 7: complete (trong giới hạn không triển khai và không chi tiền)
Tài liệu vận hành, tự rà soát bảo mật, quét lỗ hổng và giấy phép, thử tải (thực tế + stress, 2 bản API). Báo giá cloud/SMS **chưa có** (cần người dùng duyệt nhà cung cấp). **Chưa** triển khai cloud, **chưa** phát hành bản cài. Rà soát cuối là **tự rà soát** (không có reviewer độc lập).

## Ruling (quyết định agent tự đưa ra)
- Ruling: Thư mục dự án = `YahooChat` hiện tại — nếu sai: di chuyển cả repo.
- Ruling: Không `git init`/commit vì người dùng chưa yêu cầu — nếu sai: chạy `git init` và commit một lần.
- Ruling: Tắt `mod_offline`, chỉ dùng MAM làm kho tin offline, để quy tắc 30 ngày áp dụng ở một chỗ — nếu sai: client XMPP bên thứ ba không có MAM sẽ không nhận được tin offline (MVP chỉ có client của dự án).
- Ruling: Prosody lưu dữ liệu vào cùng PostgreSQL (role riêng) → một bản backup, một job xóa — nếu sai: phải tách DB khi scale.
- Ruling: Một token phiên opaque 30 ngày thay vì access + refresh token — nếu sai: thêm refresh token sau, không phá vỡ API.
- Ruling: Presence đi qua XMPP; sự kiện realtime dùng headline XMPP thay vì WebSocket riêng — nếu sai: thêm kênh WS.
- Ruling: Quản trị chỉ qua CLI/SSH, không có endpoint quản trị qua mạng — nếu sai: cần làm giao diện quản trị có MFA.
- Ruling: Lời mời gửi tới người đã chặn mình vẫn trả 201 nhưng bị ẩn với người nhận (không lộ việc chặn); lịch sử chat sau khi chặn giữ tới khi hết hạn 30 ngày — nếu sai: đổi chính sách xóa lịch sử khi chặn.
- ~~Ruling: Buzz tới bạn chưa mở cửa sổ chat chỉ hiện thông báo~~ — **Thay ngày 2026-11-20 theo yêu cầu chủ dự án:** tin nhắn đến trực tiếp hoặc Buzz khi chưa mở cửa sổ chat → cửa sổ tự bật lên nổi trên cùng, không lấy focus bàn phím; Buzz thì rung. Cửa sổ thu nhỏ giữ đúng thiết kế §3.5 (chỉ thông báo). Có tùy chọn tắt "Tự mở cửa sổ chat". Tin từ đồng bộ lịch sử không bật cửa sổ.
- Sự cố 2026-11-20: bộ test dùng chung database với máy chủ dùng thử nên `npm test` đã xóa 2 tài khoản dùng thử của chủ dự án. Đã sửa: test chạy trên bộ máy chủ riêng (`infra/.env.test`, project `yahoochat-test`), có chốt chặn `YC_TEST_STACK=1`; đã kiểm chứng DB dùng thử không đổi sau toàn bộ test.
- Lỗi tìm thấy 2026-11-20 (test `session.e2e`): nút Đăng xuất làm thoát app (đóng hết cửa sổ trước khi mở màn hình đăng nhập) và để lõi chat rỗng. Đã sửa.
- Ruling: Client không ghi lịch sử ra đĩa (chỉ trong bộ nhớ, đồng bộ lại từ MAM khi đăng nhập) — nếu sai: không xem được lịch sử khi offline.
- Ruling: Mật khẩu tối thiểu 10 ký tự (thiết kế chưa quy định) — nếu sai: chỉnh một hằng số.
- Ruling: Tên hiển thị tạm "Hoài Niệm Chat" thay cho "YahooChat" để tránh dùng thương hiệu Yahoo (thiết kế §4). **Đã được thay ngày 2026-11-20:** chủ dự án chốt tên **"Zahu!Messenger"** (tệp cài `ZahuMessenger`). Rủi ro gần nhãn hiệu "Yahoo! Messenger" đã ghi ở `docs/licenses.md`.
- Ruling: Client bắt buộc `xmpps://` (TLS trực tiếp, 5223), không chấp nhận STARTTLS — nếu sai: không có (biện pháp bảo mật).
- Ruling: Sửa deadlock bằng `FOR NO KEY UPDATE`; test hồi quy trong tiến trình không tái hiện được lỗi, nên bằng chứng là thử tải với 2 tiến trình — nếu sai: deadlock vẫn có thể xuất hiện ở điều kiện khác; giám sát lỗi 500.
- Ruling: Nâng Electron 38→43.8.12 và nodemailer 7→10.6.0 do advisory mức High (chọn nhánh 43, bản vá mới nhất của nhánh ổn định) — nếu sai: đổi sang nhánh 44/45.
- Ruling: Chấp nhận 6 advisory mức Moderate trong `minimatch` (công cụ build, không phân phối) — nếu sai: chờ electron-builder phát hành bản vá.
- Ruling: Không dùng subagent reviewer vì người dùng không yêu cầu; rà soát cuối là tự rà soát — nếu sai: chạy `/code-review` hoặc rà soát độc lập.

## Nhánh `vercel-host` — chuyển sang Vercel + Supabase (2026-12-08)
Yêu cầu của chủ dự án: triển khai trên Vercel, mọi DB/server dùng gói miễn phí, DB là Supabase hoặc Firebase. Chi tiết ở [ADR 003](decisions/003-vercel-supabase.md) và [deploy-vercel-supabase.md](deploy-vercel-supabase.md).
- Kết quả kiểm thử trên Supabase local:

  | Bộ test | Kết quả |
  |---|---|
  | API (gồm 9 test Realtime/RLS tích hợp) | 41/41 |
  | `tsc` | sạch |
  | contracts | 5/5 |
  | client unit | 24/24 |
  | E2E hai client | 11/11 |
  | UI Electron | 19/19 |
  | Bundle Vercel qua launcher giả lập | smoke OK |
- Ruling: Chọn **Supabase** thay Firebase. Lý do: giữ được PostgreSQL, toàn bộ schema/ràng buộc và CLI/backup; có Realtime với RLS; gói free không cần thẻ. Nếu sai thì phải viết lại tầng dữ liệu sang Firestore.
- Ruling: Bỏ Prosody/XMPP. Tin nhắn đi qua RPC `yc_send_message` cộng Broadcast. Trạng thái dùng Realtime Presence. Lịch sử lưu ở `app.messages`. Nếu sai thì cần một máy chủ XMPP chạy liên tục, không có ở gói free của Vercel.
- Ruling: Phiên Realtime được cấp bằng Supabase Auth admin (`generate_link` → `verify`) cho một user ẩn cùng id, thay vì tự ký JWT. Bảng `app.sb_sessions` gắn phiên JWT với phiên app nên thu hồi có hiệu lực ngay. Nếu sai thì chuyển sang khóa ký JWT riêng.
- Ruling: Đổi `argon2` (native) sang `hash-wasm` argon2id, cùng tham số, vì Vercel không build native ổn định. Hash cũ dạng PHC vẫn đọc được.
- Ruling: Môi trường test là Supabase local (`npm run supabase:start`). Test từ chối chạy nếu DB không phải local.
- Ruling: Giữ nguyên `infra/.env` và `infra/.env.test` (bí mật local của chủ dự án, không theo dõi bởi git). Đã xóa phần còn lại của `infra/`.
- Ruling: Buzz chỉ giao khi người nhận gửi nhịp tim trong 60 giây gần nhất. Client gửi nhịp tim mỗi 25 giây.
- Chưa làm (cần chủ dự án): tạo tài khoản Supabase/Vercel, đẩy nhánh lên GitHub, deploy theo hướng dẫn, build bản cài với `apiBase` thật.

## Nhánh `vercel-host` — 5 tính năng giao diện mới (2026-12-09)
Yêu cầu của chủ dự án (kèm 6 ảnh mẫu): ảnh đại diện, icon ngủ khi đăng xuất, định dạng chữ, gửi ảnh, gọi video.

| # | Tính năng | Cách làm |
|---|---|---|
| 1 | Ảnh đại diện | Góc trên trái danh bạ (bấm để đổi), ảnh nhỏ trên từng dòng bạn bè, ảnh 96 px ở cột phải cửa sổ chat ngang khung lịch sử. Cài đặt → "Hình đại diện" (chọn/xóa). Client cắt vuông giữa ảnh, thu về **256×256** JPEG; API `PUT /v1/me/avatar` kiểm tra lại đúng 256×256 |
| 2 | Icon đang ngủ | `renderer/logo-sleep.svg` + `assets/icon-sleep.png` (vẽ mới, mắt nhắm, Zzz, trăng khuyết) cho màn hình đăng nhập và icon cửa sổ đăng nhập (chưa đăng nhập / sau khi đăng xuất) |
| 3 | Kiểu chữ | Nút **T** mở thanh định dạng: Đậm/Nghiêng/Gạch chân, màu, phông (9 phông có sẵn trên Windows), cỡ (8–24). Áp cho ô soạn và tin gửi đi; người nhận thấy đúng kiểu. Lưu vào `settings.json` (`textStyle`) làm mặc định cho mọi cửa sổ chat sau |
| 4 | Gửi ảnh | Nút ảnh, dán (Ctrl+V) hoặc kéo thả. Client thu nhỏ vào khung **640×480** (giữ tỉ lệ), luôn mã hóa lại (bỏ EXIF/GPS). API `POST /v1/messages/image` kiểm tra lại kích thước. Ảnh hiện ngay trong khung chat, bấm để phóng to |
| 5 | Gọi video/thoại | Thanh nút tròn "Video Call" / "Voice Call" dưới tiêu đề. WebRTC ngang hàng; tín hiệu qua RPC `yc_call_signal` + Realtime. Đổ chuông, Nghe/Từ chối, tắt micro/camera, kết thúc, cuộc gọi nhỡ, máy bận, tự bật cửa sổ chat khi có cuộc gọi đến |

- Migration mới: `supabase/migrations/20261209000001_avatar_image_style_call.sql` (đã áp dụng trên Supabase local; **chưa** chạy `db:push` lên project thật).
- Kết quả kiểm thử (Supabase local):

  | Bộ test | Kết quả |
  |---|---|
  | contracts | 8/8 |
  | API (thêm `media.test.ts`: avatar, ảnh, kiểu chữ, tín hiệu gọi) | 47/47 |
  | `tsc` | sạch |
  | client unit | 25/25 |
  | E2E hai client | 11/11 |
  | UI Electron (thêm `features.e2e` 7 test và `call.e2e` 3 test chạy **hai** app Electron gọi video thật bằng camera giả lập) | 29/29 |
  | Bundle Vercel | build OK |
- Ruling: Ảnh (avatar + ảnh chat) lưu trong Postgres (`app.avatars`, `app.message_images`), không dùng Supabase Storage — một nơi sao lưu, ảnh chat tự xóa theo tin (ON DELETE CASCADE) bằng job 30 ngày có sẵn. Nếu sai: DB 500 MB của gói Free đầy nhanh nếu gửi rất nhiều ảnh → chuyển sang Storage.
- Ruling: Ảnh chat gửi qua API (không qua RPC) để server đọc được kích thước thật; payload Realtime chỉ có thông tin ảnh (Realtime giới hạn kích thước tin), dữ liệu ảnh tải riêng bằng `yc_message_image` khi hiển thị. Client giữ tối đa 80 ảnh trong bộ nhớ.
- Ruling: Kiểu chữ là **một** mặc định chung cho mọi cửa sổ chat (đổi ở cửa sổ nào cũng lưu làm mặc định), không lưu riêng theo từng người bạn. Nếu sai: thêm khóa theo userId trong `textStyle`.
- Ruling: Thêm cả nút **Voice Call** (ảnh mẫu số 6 có cả hai nút; cùng một luồng WebRTC).
- Ruling: STUN mặc định `stun:stun.l.google.com:19302`, không có TURN (TURN thường mất phí). Hệ quả: mạng chặn kết nối trực tiếp không gọi được; hai máy biết địa chỉ IP của nhau khi gọi (đặc điểm của WebRTC ngang hàng). Đổi bằng `iceServers` trong `app-config.json`.
- Ruling: Quyền camera/micro chỉ được cấp cho **cửa sổ chat đang có cuộc gọi** (main kiểm tra `activeCall`); ngoài cuộc gọi vẫn bị từ chối như trước (test bảo mật số 5 + test cuộc gọi kiểm tra cả hai chiều).
- Ruling: Mỗi lúc một cuộc gọi; có cuộc gọi khác đến khi đang gọi → tự trả "bận". Không ghi lại cuộc gọi vào lịch sử server.
- Ruling: Góc trên trái danh bạ đổi logo thành ảnh đại diện của mình (theo ảnh mẫu 1); logo vẫn ở cửa sổ chat, icon cửa sổ và màn hình đăng nhập.
- Chưa làm (cần chủ dự án): `npm run db:push` lên Supabase thật, đẩy code để Vercel build lại, build lại bộ cài Windows. Agent không commit/đẩy code vì chưa được yêu cầu.

## Nhánh `vercel-host` — đợt 2: chưa đọc, trạng thái, đăng nhập cổ điển, đã xem, khóa nút gọi (2026-12-09)
Yêu cầu của chủ dự án (kèm 3 ảnh mẫu):

| # | Yêu cầu | Cách làm |
|---|---|---|
| 1 | Nick in đậm khi có tin chưa đọc | Lõi giữ danh sách tin đến chưa xem theo từng bạn (`unread` trong `contactsView`). Dòng danh bạ có lớp `unread` → nick đậm; bình thường nick **không** đậm. Tin coi là đã xem khi cửa sổ chat đang hiện **và** được focus (cửa sổ tự bật lên mà chưa bấm vào thì vẫn đậm). Đồng bộ giữa các máy qua sự kiện `seen` (self) và cột `read` của lịch sử |
| 2 | Trạng thái nghiêng cạnh nick | `Nick - dòng trạng thái` trên cùng một dòng, phần trạng thái chữ nghiêng màu xám; không đặt dòng trạng thái mà đang Bận/Vắng mặt thì hiện chữ đó |
| 3 | Giao diện đăng nhập như ảnh 3 (tiếng Việt) | Dải tiêu đề tím, thanh menu "Messenger / Trợ giúp" (Đăng nhập, Đăng ký nick mới…, Quên mật khẩu…, Thoát; Giới thiệu), logo lớn (logo ngủ của Zahu, không dùng logo bên thứ ba), "Nick Zahu!:", "Mật khẩu:", liên kết "Đăng ký nick mới…", 3 ô chọn **Ghi nhớ nick của tôi / Tự động đăng nhập / Đăng nhập ở chế độ ẩn với mọi người**, nút "Đăng nhập", "Quên mật khẩu?" ở đáy. Cửa sổ 320×600 nền trắng |
| 4 | "Đã gửi" / "Đã xem"; bạn Ẩn thì không "đã xem" | Migration `20261209000002_read_receipts.sql`: cột `read_at`, `read_hidden`; RPC `yc_ack_read(p_ids, p_hidden)`. Đang Ẩn (client báo **hoặc** nhịp tim gần nhất là Ẩn) → ghi nhận đã đọc cho chính mình nhưng **không** báo người gửi, kể cả sau này hết Ẩn; lịch sử của người gửi cũng trả `read=false`. Nhãn: đang gửi… / đã gửi / đã xem / không gửi được |
| 5 | Khóa nút Video/Voice Call khi bạn Offline/Ẩn | Nút mờ (`disabled`), tooltip "chỉ gọi được khi … đang online", bấm không có tác dụng; bật lại ngay khi bạn online. Cuộc gọi đang diễn ra không bị ngắt |

- Sửa lỗi có sẵn phát hiện khi kiểm thử: Supabase Realtime chỉ cho **5 lần track/untrack mỗi 30 giây** mỗi kết nối (`CLIENT_PRESENCE_MAX_CALLS`/`WINDOW_MS`, Supabase Cloud dùng cùng mặc định); vượt thì server **đóng kênh presence** ("Client presence rate limit exceeded") và bạn bè thấy mình Offline tới khi mở lại app. Lõi giờ tự giới hạn 4 lần/30 giây, gộp các lần đổi liên tiếp (chỉ gửi trạng thái mới nhất, giao diện không bị treo), và tự tạo lại kênh nếu bị đóng/lỗi.
- Kết quả kiểm thử (Supabase local, sau `db:reset`): API 48/48 (thêm test "đã xem" + Ẩn), `tsc` sạch, client unit 30/30, E2E hai client 11/11, UI Electron 34/34 (thêm `status-read.e2e` 5 test). Ảnh: `docs/screenshots/20…23-*.png`.
- Ruling: "Ghi nhớ nick của tôi" chỉ nhớ nick; **không** lưu mật khẩu (giữ nguyên nguyên tắc cũ). "Tự động đăng nhập" là tùy chọn `rememberMe` cũ (lưu phiên mã hóa DPAPI).
- Ruling: Trạng thái "đã chuyển" (tin tới máy bạn) giờ hiển thị chung là "đã gửi" theo yêu cầu chỉ có hai trạng thái; dữ liệu `delivered` vẫn giữ.
- Ruling: Tin xem lúc đang Ẩn không bao giờ chuyển thành "đã xem" với người gửi.
- Đã làm theo yêu cầu (2026-12-09): commit `4fb41d6` và push nhánh `vercel-host`; `db:push` migration `20261209000002_read_receipts.sql` lên Supabase thật (qivlhvxrhjupiuhpoxwq); build bộ cài `apps/windows/dist/ZahuMessenger Setup 0.1.0.exe` (apiBase `https://yahoo-retro.vercel.app`, chưa ký số), test fuse/chống sửa trên exe 5/5. Code API không đổi nên Vercel không cần deploy lại. **Chưa** gộp vào `main`.

## Bản di động Android/iPhone — `apps/mobile` (2026-12-09)
Yêu cầu: "Phát triển app để cài trên iphone và android, xuất ra file cài trực tiếp". Hướng dẫn cài/build: `docs/mobile.md`.

- Capacitor 9.1 (một WebView). `src/shell.js` thay main process của Electron; mỗi cửa sổ cũ (đăng nhập/danh bạ/chat) là một
  `<iframe>` nạp **nguyên** `apps/windows/renderer`; `frame-shim.js` tạo `window.yc` nối về shell (thay preload + IPC, vẫn sao chép
  dữ liệu qua lại như IPC). Lõi `apps/windows/core/chat-core.js` chạy trong WebView (đổi nhỏ: bỏ `Buffer`/`node:crypto`, test cũ vẫn pass).
- API Vercel không mở CORS → gọi API qua HTTP gốc của hệ điều hành (`CapacitorHttp`, `src/native-fetch.js`, chỉ https). Supabase Realtime/RPC đi thẳng từ WebView. **Không đổi gì phía máy chủ.**
- Plugin: App (nút Quay lại, tiền/hậu cảnh → kết nối lại), Preferences (cài đặt + token phiên), Haptics (rung khi Buzz/cuộc gọi), Local Notifications (thông báo khi app nằm nền), Keyboard.
- Android: quyền camera/micro/thông báo/rung; tắt sao lưu đám mây (`allowBackup=false`, `data_extraction_rules.xml`); ký v2 bằng khóa RSA 3072 tự tạo ở `apps/mobile/signing/` (gitignore). iOS: mô tả quyền camera/micro/ảnh trong Info.plist; build .ipa chưa ký bằng GitHub Actions (`.github/workflows/mobile-ios.yml`, macOS).
- Icon/màn hình chờ vẽ từ `logo.svg` (`npm run icons -w apps/mobile`).
- Kết quả: `apps/mobile/release/ZahuMessenger-0.1.0.apk` (1,6 MB, minSdk 26, targetSdk 37, `apksigner verify` v2 OK). Cài + mở trên máy ảo Android 15 (Pixel 6): màn hình đăng nhập đúng, đăng nhập sai trả đúng lỗi từ máy chủ thật `yahoo-retro.vercel.app` (đường HTTP gốc hoạt động); cài đè bản build lại thành công. Test đơn vị di động 4/4; E2E di động 4/4 (Edge giả lập 412×915 cảm ứng, API + Supabase local: đăng nhập, danh bạ Online, dải thông báo + nick đậm, chạm mở chat → bên gửi thấy "đã xem", gửi tin/smiley, Buzz rung màn hình, quay lại/đóng chat, đăng xuất nhớ nick); test cũ: contracts/API/client unit đều pass. Ảnh: `docs/screenshots/mobile-*.png`.
- Đã làm theo yêu cầu (2026-12-09): push `vercel-host` (783f517), gộp vào `main` (485a5f4, đã thử trước lệnh cài/build Vercel trên bản gộp; production `/healthz` 200 sau deploy) và push; đẩy tag `mobile-v0.1.0` → workflow "Bản iPhone (.ipa)" chạy thành công (run 48255712943), artifact `ZahuMessenger-iphone` 1,75 MB, hết hạn 2027-01-08.
- **Sửa lỗi 0.1.1 (2026-12-09, người dùng báo):** trên Android đăng nhập xong báo "Lỗi kết nối: Yêu cầu không hợp lệ", bạn bè Offline, không chat được. Nguyên nhân: HTTP gốc của Android tự gắn `Content-Type: application/x-www-form-urlencoded` cho POST/DELETE **không body** → Fastify trả 400 cho `POST /v1/realtime/session` (bước mở realtime ngay sau đăng nhập; cũng ảnh hưởng xóa bạn/bỏ chặn/xóa ảnh). Test E2E trên Edge không bắt được vì trình duyệt không gắn header này. Sửa `native-fetch.js`: POST/PUT/PATCH/DELETE không body luôn gửi JSON `{}`. Đã tái hiện lỗi rồi xác nhận hết lỗi trên máy ảo Android với API + Supabase local (`YC_MOBILE_TEST_API_BASE=http://127.0.0.1:18090 npm run apk` + `adb reverse`): "Đã kết nối", bạn Online, gửi/nhận tin, "đã xem", Buzz; chặn/bỏ chặn/xóa ảnh/realtime session đều OK. Cài đè 0.1.0 → 0.1.1 OK. Test đơn vị 4/4, E2E di động 4/4.
- **Chưa kiểm được**: cài .ipa lên iPhone thật (cần Sideloadly + Apple ID của chủ dự án); gọi video/thoại trên điện thoại thật; đăng nhập tài khoản thật trên điện thoại (agent không có tài khoản thật).
- Ruling: Tin nhắn đến chỉ hiện dải thông báo, không tự chuyển màn hình; Buzz (khi đang ở danh bạ) và cuộc gọi đến thì chuyển sang màn hình chat.
- Ruling: Chạm một lần vào dòng bạn bè là mở chat (điện thoại không có nhấp đúp); ẩn nút 💬, luôn hiện nút ⋯.
- Ruling: Token phiên trên điện thoại lưu bằng Preferences (vùng riêng của app, không sao lưu đám mây) thay vì DPAPI; không lưu mật khẩu.
- Ruling: Build APK trong thư mục tạm ngoài OneDrive (`%LOCALAPPDATA%\ZahuMessenger\stage`) vì Java không chạy trong đường dẫn có dấu và OneDrive khóa tệp.
- Giới hạn: không có thông báo đẩy khi app bị đóng hẳn (cần FCM/APNs + máy chủ); iPhone cài miễn phí bằng Sideloadly/AltStore phải ký lại mỗi 7 ngày.

## Việc còn mở (cần người dùng quyết định)
1. ~~Tên sản phẩm chính thức~~ — đã chốt "Zahu!Messenger" (2026-11-20); còn cần đánh giá rủi ro nhãn hiệu (xem licenses.md).
2. Nhà cung cấp cloud, tên miền, SMTP, SMS (cần báo giá thật; agent không tạo tài khoản trả phí).
3. Chính sách xóa tài khoản (chưa triển khai).
4. Chứng chỉ ký mã cho bản cài Windows.
5. Ghim bản phát hành Prosody 13.0.x theo digest.
6. Rà soát bảo mật độc lập; thử tải trên máy chủ thật.
7. Cho phép phát hành bản cài nội bộ và gửi mã mời thật.
8. Bản di động: chạy workflow iPhone trên GitHub; chọn cách phát hành iPhone (Sideloadly miễn phí 7 ngày / Apple Developer 99 USD/năm); thông báo đẩy khi app đóng (FCM/APNs); sao lưu khóa ký `apps/mobile/signing/`.
