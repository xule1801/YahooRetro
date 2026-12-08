import { existsSync } from "node:fs";
// Test chạy trên Supabase LOCAL (`npx supabase start`, Docker) vì test xóa dữ liệu.
// Tuyệt đối không trỏ .env.test vào Supabase cloud (môi trường dùng thử/thật).
const envFile = new URL("../../../.env.test", import.meta.url);
if (!existsSync(envFile)) throw new Error("Thiếu .env.test — tạo từ .env.test.example rồi chạy `npx supabase start`");
process.loadEnvFile(envFile);
if (process.env.YC_TEST_STACK !== "1") throw new Error("Từ chối chạy test: không phải môi trường test (YC_TEST_STACK=1)");
const u = new URL(process.env.YC_DATABASE_URL!);
if (!["127.0.0.1", "localhost"].includes(u.hostname)) throw new Error("Từ chối chạy test: YC_DATABASE_URL không phải Supabase local");
