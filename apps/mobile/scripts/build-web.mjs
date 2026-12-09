// Dựng thư mục www/ cho Capacitor:
//   - chép nguyên giao diện renderer của bản Windows (apps/windows/renderer) + contracts dùng chung;
//   - chèn frame-shim.js (thay preload) và mobile.css vào 3 trang login/contacts/chat;
//   - đóng gói vỏ ứng dụng (src/shell.js + lõi chat apps/windows/core + supabase-js) thành www/shell.js.
import { cpSync, rmSync, mkdirSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { build } from "esbuild";
import { injectMobile } from "./inject.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const RENDERER = join(ROOT, "../windows/renderer");
// YC_WWW_OUT / YC_MOBILE_TEST_API_BASE: chỉ dùng cho test (dựng bản trỏ sang API local). Tên riêng để không trùng
// YC_API_BASE của bản Windows — bản phát hành không bao giờ bị trỏ sai máy chủ do biến môi trường có sẵn.
const OUT = process.env.YC_WWW_OUT ?? join(ROOT, "www");
const API_OVERRIDE = process.env.YC_MOBILE_TEST_API_BASE || null;
const SRC = join(ROOT, "src");

// contracts dùng chung → renderer/vendor (như sync-contracts của bản Windows)
mkdirSync(join(RENDERER, "vendor"), { recursive: true });
copyFileSync(join(ROOT, "../../packages/contracts/index.js"), join(RENDERER, "vendor/contracts.js"));

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
cpSync(RENDERER, OUT, { recursive: true });

for (const page of ["login.html", "contacts.html", "chat.html"]) {
  const p = join(OUT, page);
  writeFileSync(p, injectMobile(readFileSync(p, "utf8")));
}
for (const f of ["index.html", "shell.css", "frame-shim.js", "mobile.css"]) copyFileSync(join(SRC, f), join(OUT, f));

await build({
  entryPoints: [join(SRC, "shell.js")],
  outfile: join(OUT, "shell.js"),
  bundle: true, format: "esm", platform: "browser", target: ["es2022", "safari15", "chrome100"],
  alias: { "node:events": "events" },
  define: { __YC_API_BASE_OVERRIDE__: JSON.stringify(API_OVERRIDE) },
  minify: true, sourcemap: false, legalComments: "none",
  logLevel: "warning",
});
console.log(`${OUT} đã sẵn sàng${API_OVERRIDE ? " (API: " + API_OVERRIDE + ")" : ""}`);
