// Đóng gói tệp cài Android (.apk đã ký) để cài trực tiếp lên điện thoại:  npm run apk -w apps/mobile  (hoặc npm run mobile:apk)
//   1) dựng www/ và đồng bộ sang dự án Android (cap sync);
//   2) lần đầu: tạo khóa ký riêng (signing/zahu-release.jks + keystore.properties, mật khẩu ngẫu nhiên) — KHÔNG commit, PHẢI sao lưu;
//   3) chép dự án Android + plugin Capacitor sang thư mục tạm NGOÀI OneDrive (%LOCALAPPDATA%\ZahuMessenger\stage) rồi build ở đó:
//      - Java/Gradle trên Windows không chạy được trong đường dẫn có dấu ("Tài liệu");
//      - OneDrive khóa tệp vừa ghi khi đồng bộ → Gradle báo "unreadable inputs"/"Unable to delete directory";
//   4) release/ZahuMessenger-<phiên bản>.apk + mã SHA-256.
// Chế độ CHỈ ĐỂ TEST: YC_MOBILE_TEST_API_BASE=http://127.0.0.1:<cổng> → bản debug trỏ tới API local, cho phép http tới 127.0.0.1
// (dùng với `adb reverse tcp:<cổng> tcp:<cổng>` và tcp:54321 của Supabase local) → release/ZahuMessenger-test-local.apk.
// Không bao giờ phát bản này cho người dùng.
// Cần: JDK 21 (tự dùng JDK đi kèm Android Studio nếu chưa đặt JAVA_HOME) và Android SDK (ANDROID_HOME hoặc %LOCALAPPDATA%\Android\Sdk).
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync, copyFileSync, readFileSync, cpSync, rmSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, join, basename } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const REPO = join(ROOT, "../..");
const ANDROID = join(ROOT, "android");
const SIGNING = join(ROOT, "signing");
const WIN = process.platform === "win32";
const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
const TEST_API = process.env.YC_MOBILE_TEST_API_BASE || null;
if (TEST_API && !/^http:\/\/127\.0\.0\.1:\d+$/.test(TEST_API)) { console.error("YC_MOBILE_TEST_API_BASE chỉ nhận http://127.0.0.1:<cổng>"); process.exit(1); }

function run(cmd, args, opts = {}, shown = args.join(" ")) {
  console.log(`> ${basename(cmd)} ${shown}`);
  const r = spawnSync(cmd, args, { stdio: "inherit", shell: WIN, ...opts });
  if (r.status !== 0) { console.error(`Lỗi khi chạy ${cmd} (mã ${r.status})`); process.exit(r.status ?? 1); }
}

// ---- môi trường Java/Android
const env = { ...process.env };
if (!env.JAVA_HOME) {
  const jbr = WIN ? "C:\\Program Files\\Android\\Android Studio\\jbr" : "/Applications/Android Studio.app/Contents/jbr/Contents/Home";
  if (existsSync(jbr)) env.JAVA_HOME = jbr;
}
const sdk = env.ANDROID_HOME || env.ANDROID_SDK_ROOT || (WIN ? join(env.LOCALAPPDATA ?? "", "Android", "Sdk") : join(env.HOME ?? "", "Library/Android/sdk"));
if (!existsSync(sdk)) { console.error(`Không thấy Android SDK (${sdk}). Cài Android Studio hoặc đặt ANDROID_HOME.`); process.exit(1); }
env.ANDROID_HOME = sdk;
const bin = (name) => (env.JAVA_HOME ? join(env.JAVA_HOME, "bin", WIN ? `${name}.exe` : name) : name);

// ---- 1) web → android
run("npm", ["run", "build:web"], { cwd: ROOT, env });
run("npx", ["cap", "sync", "android"], { cwd: ROOT, env });

// ---- 2) khóa ký
const props = join(SIGNING, "keystore.properties");
if (!existsSync(props)) {
  mkdirSync(SIGNING, { recursive: true });
  const pass = randomBytes(18).toString("base64url");
  // Gọi thẳng keytool (không qua cmd: đường dẫn có dấu bị hỏng), không in mật khẩu ra màn hình.
  run(bin("keytool"), ["-genkeypair", "-keystore", "zahu-release.jks", "-alias", "zahu", "-keyalg", "RSA", "-keysize", "3072",
    "-validity", "10000", "-storepass", pass, "-keypass", pass, "-dname", "CN=Zahu Messenger, O=Zahu, C=VN"], { env, cwd: SIGNING, shell: false },
    "-genkeypair -keystore zahu-release.jks -alias zahu (mật khẩu ngẫu nhiên, lưu trong signing/keystore.properties)");
  writeFileSync(props, `storeFile=zahu-release.jks\nstorePassword=${pass}\nkeyAlias=zahu\nkeyPassword=${pass}\n`);
  console.log("Đã tạo khóa ký mới tại apps/mobile/signing/ — HÃY SAO LƯU thư mục này (mất khóa thì không cập nhật được app đã cài).");
}

// ---- 3) dàn dựng ngoài OneDrive (giữ nguyên cấu trúc thư mục tương đối mà Gradle của Capacitor tham chiếu)
const STAGE = join(WIN ? env.LOCALAPPDATA : join(env.HOME ?? "", ".cache"), "ZahuMessenger", "stage");
const S_ANDROID = join(STAGE, "apps", "mobile", "android");
const notBuildDir = (base) => (src) => !/[\\/](build|\.gradle|\.idea)([\\/]|$)/.test(src.slice(base.length));
rmSync(join(S_ANDROID, "app", "src"), { recursive: true, force: true }); // bỏ tài nguyên cũ; giữ build/.gradle để build nhanh
cpSync(ANDROID, S_ANDROID, { recursive: true, filter: notBuildDir(ANDROID) });
for (const p of ["android", "app", "haptics", "keyboard", "local-notifications", "preferences"]) {
  const from = join(REPO, "node_modules", "@capacitor", p);
  const to = join(STAGE, "node_modules", "@capacitor", p);
  rmSync(to, { recursive: true, force: true });
  cpSync(from, to, { recursive: true, filter: notBuildDir(from) });
}
const S_SIGNING = join(STAGE, "apps", "mobile", "signing");
rmSync(S_SIGNING, { recursive: true, force: true });
cpSync(SIGNING, S_SIGNING, { recursive: true });
writeFileSync(join(S_ANDROID, "local.properties"), `sdk.dir=${sdk.replace(/\\/g, "/")}\n`);
if (TEST_API) {
  // Bản test: cho phép http (chỉ dùng tới 127.0.0.1 qua adb reverse). Chỉ sửa bản sao trong thư mục tạm.
  const mf = join(S_ANDROID, "app", "src", "main", "AndroidManifest.xml");
  writeFileSync(mf, readFileSync(mf, "utf8").replace("<application", '<application android:usesCleartextTraffic="true"'));
}
console.log(`(build tại ${S_ANDROID})`);
try {
  // Chạy Gradle wrapper bằng java trực tiếp (gradlew.bat cần cmd).
  const r = spawnSync(bin("java"), ["-Dfile.encoding=UTF-8", "-Dorg.gradle.appname=gradlew", "-classpath", join(S_ANDROID, "gradle", "wrapper", "gradle-wrapper.jar"),
    "org.gradle.wrapper.GradleWrapperMain", TEST_API ? "assembleDebug" : "assembleRelease", "--no-daemon"], { cwd: S_ANDROID, env, stdio: "inherit" });
  if (r.status !== 0) { console.error(`Gradle lỗi (mã ${r.status})`); process.exitCode = 1; }
} finally {
  rmSync(S_SIGNING, { recursive: true, force: true }); // không để khóa ký nằm lại ở thư mục tạm
}
if (process.exitCode) process.exit(process.exitCode);

// ---- 4) kết quả
const apk = TEST_API ? join(S_ANDROID, "app", "build", "outputs", "apk", "debug", "app-debug.apk")
  : join(S_ANDROID, "app", "build", "outputs", "apk", "release", "app-release.apk");
if (!existsSync(apk)) { console.error("Không thấy app-release.apk (có thể chưa ký được — kiểm tra signing/keystore.properties)."); process.exit(1); }
mkdirSync(join(ROOT, "release"), { recursive: true });
const name = TEST_API ? "ZahuMessenger-test-local.apk" : `ZahuMessenger-${pkg.version}.apk`;
const out = join(ROOT, "release", name);
copyFileSync(apk, out);
const sha = createHash("sha256").update(readFileSync(out)).digest("hex");
writeFileSync(out + ".sha256", `${sha}  ${name}\n`);
console.log(`\nXong: ${out}\nSHA-256: ${sha}`);
if (TEST_API) {
  // Trả www/ và assets Android về bản thật để lần build/sync sau không lẫn bản test.
  const clean = { ...env, YC_MOBILE_TEST_API_BASE: "" };
  run("npm", ["run", "build:web"], { cwd: ROOT, env: clean });
  run("npx", ["cap", "copy", "android"], { cwd: ROOT, env: clean });
}
