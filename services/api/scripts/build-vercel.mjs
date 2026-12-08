// Đóng gói API thành Vercel Function theo Build Output API v3 (https://vercel.com/docs/build-output-api).
// Kết quả: <repo>/.vercel/output — Vercel dùng thẳng thư mục này (Git deploy) hoặc `vercel deploy --prebuilt`.
//   functions/api.func/index.mjs   một tệp ESM duy nhất (Fastify + pg + hash-wasm + nodemailer)
//   config.json                    mọi đường dẫn → /api
import { build } from "esbuild";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";

const API = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = resolve(API, "../..");
const OUT = join(ROOT, ".vercel/output");
const FUNC = join(OUT, "functions/api.func");

rmSync(OUT, { recursive: true, force: true });
mkdirSync(FUNC, { recursive: true });

await build({
  entryPoints: [join(API, "src/vercel.ts")],
  outfile: join(FUNC, "index.mjs"),
  bundle: true, platform: "node", format: "esm", target: "node22",
  minify: false, sourcemap: false, legalComments: "eof",
  external: ["pg-native"], // tùy chọn của pg, không dùng
  // Thư viện CommonJS (fastify, pg…) gọi require(): tạo require thật trong bundle ESM.
  banner: { js: "import { createRequire as __ycCreateRequire } from 'node:module'; const require = __ycCreateRequire(import.meta.url);" },
  logLevel: "warning",
});

writeFileSync(join(FUNC, ".vc-config.json"), JSON.stringify({
  runtime: process.env.YC_VERCEL_NODE_RUNTIME ?? "nodejs22.x",
  handler: "index.mjs",
  launcherType: "Nodejs",
  shouldAddHelpers: false, // Fastify tự đọc body thô
  supportsResponseStreaming: false,
  maxDuration: 30,
  memory: 1024,
  // Đặt Function gần database Supabase (mặc định Singapore — khớp Supabase region ap-southeast-1).
  regions: [process.env.YC_VERCEL_REGION ?? "sin1"],
}, null, 2));

writeFileSync(join(OUT, "config.json"), JSON.stringify({
  version: 3,
  routes: [
    { src: "/(.*)", dest: "/api", headers: { "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" } },
  ],
}, null, 2));

console.log("Đã đóng gói:", join(FUNC, "index.mjs"));
