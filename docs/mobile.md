# Zahu!Messenger trên điện thoại (Android & iPhone)

Bản di động nằm ở `apps/mobile`, đóng gói bằng [Capacitor](https://capacitorjs.com) 9. Bản này **dùng lại nguyên** lõi chat
(`apps/windows/core`) và giao diện (`apps/windows/renderer`) của bản Windows, nên tính năng giống hệt: nhắn tin, smiley,
kiểu chữ, gửi ảnh, Buzz, đổi ảnh đại diện, trạng thái/đã xem, gọi video/thoại. Máy chủ là máy chủ đang chạy
(`apps/windows/app-config.json` → `https://yahoo-retro.vercel.app`); không cần sửa gì trên Vercel/Supabase.

## 1. Cài lên điện thoại Android (tệp .apk)

Tệp cài: `apps/mobile/release/ZahuMessenger-<phiên bản>.apk` (kèm tệp `.sha256` để đối chiếu).

1. Gửi tệp `.apk` sang điện thoại (Zalo, Google Drive, cáp USB…).
2. Mở tệp trên điện thoại. Lần đầu Android hỏi **"Cho phép cài ứng dụng không rõ nguồn gốc"** cho ứng dụng đang dùng để mở tệp
   (Tệp/Files, Chrome, Zalo…) → bật cho phép → quay lại bấm **Cài đặt**.
3. Google Play Protect có thể cảnh báo "ứng dụng chưa được xác minh" (vì không phát hành qua Google Play) → **Vẫn cài đặt**.
4. Mở Zahu!Messenger, đăng nhập bằng nick như trên máy tính. Lần đầu gọi video/thoại, Android hỏi quyền camera/micro;
   Android 13+ hỏi quyền thông báo sau khi đăng nhập.

Yêu cầu: Android 8.0 trở lên.

**Cập nhật:** cài đè tệp `.apk` mới lên, dữ liệu đăng nhập được giữ. Chỉ cài đè được khi bản mới ký **cùng khóa** (xem mục 4).

## 2. Cài lên iPhone (tệp .ipa)

Apple không cho cài tệp tự build trực tiếp như Android. Có ba cách, từ dễ đến chính thức:

| Cách | Chi phí | Hạn dùng | Ghi chú |
|---|---|---|---|
| **Sideloadly / AltStore** + Apple ID thường | Miễn phí | 7 ngày, sau đó ký lại (AltStore tự ký lại khi cùng Wi-Fi với máy tính) | Tối đa 3 app tự ký trên một máy |
| Tài khoản Apple Developer + Ad Hoc | 99 USD/năm | 1 năm | Đăng ký UDID từng máy (tối đa 100 iPhone) |
| TestFlight (qua App Store Connect) | 99 USD/năm | 90 ngày/bản | Mời tới 10.000 người bằng email, không cần UDID |

### 2.1. Lấy tệp .ipa (build trên GitHub, không cần máy Mac)

Windows không build được iOS. Repo có sẵn workflow `.github/workflows/mobile-ios.yml` chạy trên máy macOS của GitHub
(miễn phí với repo công khai; repo riêng tư dùng hạn mức phút macOS của tài khoản):

1. Đẩy code lên GitHub (nhánh có `apps/mobile`).
2. Vào repo → tab **Actions** → **Bản iPhone (.ipa)** → **Run workflow**.
3. Chờ ~10–15 phút, mở lần chạy → mục **Artifacts** → tải `ZahuMessenger-iphone` (giải nén ra `ZahuMessenger-<phiên bản>-unsigned.ipa`).

Tệp này **chưa ký** — phải ký trước khi cài (bước dưới).

### 2.2. Cài bằng Sideloadly (Windows, miễn phí)

1. Cài **iTunes** (bản tải từ apple.com, không phải bản Microsoft Store) và **Sideloadly** (sideloadly.io).
2. Cắm iPhone vào máy tính bằng cáp, bấm **Tin cậy** trên iPhone.
3. Mở Sideloadly → kéo tệp `.ipa` vào → nhập Apple ID → **Start**. (Nên dùng một Apple ID phụ.)
4. Trên iPhone: **Cài đặt → Cài đặt chung → Quản lý VPN & thiết bị** → chọn Apple ID của bạn → **Tin cậy**.
5. iOS 16+: bật **Cài đặt → Quyền riêng tư & Bảo mật → Chế độ nhà phát triển** (máy khởi động lại).
6. Mở Zahu!Messenger. Sau 7 ngày app không mở được nữa → làm lại bước 3 (dữ liệu đăng nhập vẫn còn).

Yêu cầu: iOS 16 trở lên.

## 3. Khác biệt so với bản Windows

- Mỗi "cửa sổ" của bản Windows là một **màn hình**: Đăng nhập → Danh bạ → chạm vào bạn bè để mở chat; nút **‹ Danh bạ**
  (hoặc nút Quay lại của Android) để về danh bạ, **✕** để đóng cuộc chat. Các cuộc chat đang mở vẫn chạy ngầm.
- Tin nhắn đến khi đang ở màn hình khác: hiện **dải thông báo** ở đầu màn hình (chạm để mở chat), nick in đậm trong danh bạ.
  Màn hình không tự chuyển (tránh giật màn hình khi đang làm việc khác).
- **Buzz**: điện thoại rung + màn hình lắc; nếu đang ở danh bạ thì tự mở chat với người Buzz. **Cuộc gọi đến**: tự mở màn hình chat để nghe/từ chối.
- App đang **nằm nền**: tin nhắn/Buzz/cuộc gọi hiện **thông báo hệ thống** (chạm để mở đúng cuộc chat) — chỉ khi hệ điều hành
  còn giữ app chạy. Khi app bị **đóng hẳn** hoặc hệ điều hành dừng app (iPhone dừng gần như ngay khi khóa màn hình) thì
  **không có thông báo** — cần dịch vụ đẩy (Firebase Cloud Messaging / Apple Push) và phần máy chủ tương ứng, chưa làm.
  Mở lại app là nhận đủ tin nhắn (đồng bộ lịch sử), bạn bè thấy mình Offline trong lúc app không chạy.
- "Tự động đăng nhập": token phiên lưu trong vùng dữ liệu riêng của app (Android SharedPreferences, iOS UserDefaults),
  không sao lưu lên đám mây; **không** lưu mật khẩu.

## 4. Build lại tệp cài (cho người phát triển)

```bash
npm install                 # ở thư mục gốc repo
npm run mobile:apk          # → apps/mobile/release/ZahuMessenger-<phiên bản>.apk
npm test -w apps/mobile     # test đơn vị
npm run test:e2e -w apps/mobile   # E2E: chạy app trong Edge giả lập điện thoại, nối API + Supabase LOCAL (cần npm run supabase:start)
npm run icons -w apps/mobile      # vẽ lại icon/màn hình chờ từ apps/windows/renderer/logo.svg
```

Thử trên máy ảo/điện thoại Android với máy chủ **local** (không đụng dữ liệu thật) — bản debug, không phát cho người dùng:

```bash
YC_MOBILE_TEST_API_BASE=http://127.0.0.1:18090 npm run apk -w apps/mobile   # → release/ZahuMessenger-test-local.apk
adb reverse tcp:18090 tcp:18090 && adb reverse tcp:54321 tcp:54321          # API local + Supabase local
```
(Gỡ bản phát hành trước khi cài bản test vì khác chữ ký.)

- Cần Android Studio (dùng JDK đi kèm) và Android SDK. Script tự chép dự án ra `%LOCALAPPDATA%\ZahuMessenger\stage` để build
  (Java không chạy được trong đường dẫn có dấu "Tài liệu", và OneDrive khóa tệp đang đồng bộ).
- **Khóa ký** tạo tự động lần đầu ở `apps/mobile/signing/` (không commit). **Phải sao lưu thư mục này** ở nơi an toàn:
  mất khóa thì bản sau không cài đè được, người dùng phải gỡ app (mất phiên đăng nhập) rồi cài lại.
- Đổi phiên bản: sửa `version` trong `apps/mobile/package.json`, `versionCode`/`versionName` trong `android/app/build.gradle`
  (versionCode phải tăng), `MARKETING_VERSION` trong `ios/App/App.xcodeproj/project.pbxproj`.
- Sửa giao diện/lõi chat ở `apps/windows/…` là cả hai bản cùng đổi; phần riêng của di động ở `apps/mobile/src`:
  `shell.js` (thay main process: màn hình, Buzz, cuộc gọi, thông báo, lưu phiên), `frame-shim.js` (thay preload),
  `native-fetch.js` (gọi API qua HTTP gốc của hệ điều hành vì API không mở CORS), `mobile.css`.
