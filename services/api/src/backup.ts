// Sao lưu/khôi phục dữ liệu ứng dụng trên Supabase (schema app) — mã hóa AES-256-GCM, giữ tối đa N ngày.
// Gói Supabase Free không có bản sao lưu tải về được, nên chạy lệnh này định kỳ từ máy quản trị.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Clock } from "./clock.ts";
import { DAY } from "./clock.ts";

const MAGIC = Buffer.from("YCB1");
const FILE_RE = /^yc-\d{8}T\d{6}Z\.dump\.enc$/;

function keyBuf(hex: string) {
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) throw new Error("YC_BACKUP_KEY phải là 64 ký tự hex (32 byte)");
  return Buffer.from(hex, "hex");
}

/** Định dạng: "YCB1" | iv(12) | tag(16) | ciphertext */
export function encryptBuffer(data: Buffer, keyHex: string) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", keyBuf(keyHex), iv);
  c.setAAD(MAGIC);
  const ct = Buffer.concat([c.update(data), c.final()]);
  return Buffer.concat([MAGIC, iv, c.getAuthTag(), ct]);
}

export function decryptBuffer(blob: Buffer, keyHex: string) {
  if (blob.length < 32 || !blob.subarray(0, 4).equals(MAGIC)) throw new Error("Không phải tệp backup của hệ thống");
  const d = createDecipheriv("aes-256-gcm", keyBuf(keyHex), blob.subarray(4, 16));
  d.setAAD(MAGIC);
  d.setAuthTag(blob.subarray(16, 32));
  return Buffer.concat([d.update(blob.subarray(32)), d.final()]);
}

/** Xóa backup cũ hơn `days` ngày (theo thời điểm sửa đổi tệp). Chỉ đụng tệp đúng mẫu tên. */
export function pruneBackups(dir: string, clock: Clock, days: number) {
  const cutoff = clock.now().getTime() - days * DAY;
  const removed: string[] = [];
  for (const f of readdirSync(dir)) {
    if (!FILE_RE.test(f)) continue;
    if (statSync(join(dir, f)).mtimeMs < cutoff) { unlinkSync(join(dir, f)); removed.push(f); }
  }
  return removed;
}

/**
 * Chạy pg_dump/pg_restore/psql. Ưu tiên công cụ PostgreSQL cài trên máy (YC_PG_BIN hoặc PATH);
 * nếu không có thì chạy trong container postgres:17 bằng Docker (không cần cài PostgreSQL).
 */
function pgTool(tool: "pg_dump" | "pg_restore" | "psql", args: string[], dbUrl: string | null, input?: Buffer): Promise<Buffer> {
  const useDocker = process.env.YC_PG_USE_DOCKER === "1" || (!process.env.YC_PG_BIN && !hasLocalTool(tool));
  let cmd: string, argv: string[];
  if (useDocker) {
    // Trong container, 127.0.0.1 là chính container → trỏ về máy host (Supabase local).
    const url = dbUrl?.replace(/@(127\.0\.0\.1|localhost)(:|\/)/,"@host.docker.internal$2");
    cmd = "docker";
    argv = ["run", "--rm", "-i", "postgres:17-alpine", tool, ...(url ? ["--dbname", url] : []), ...args];
  } else {
    cmd = process.env.YC_PG_BIN ? join(process.env.YC_PG_BIN, tool) : tool;
    argv = [...(dbUrl ? ["--dbname", dbUrl] : []), ...args];
  }
  return new Promise((res, rej) => {
    const p = spawn(cmd, argv, { stdio: ["pipe", "pipe", "pipe"] });
    const out: Buffer[] = [], err: Buffer[] = [];
    p.stdout.on("data", (d) => out.push(d));
    p.stderr.on("data", (d) => err.push(d));
    p.on("error", rej);
    // Không đưa chuỗi kết nối (có mật khẩu) vào thông báo lỗi.
    p.on("close", (code) => code === 0 ? res(Buffer.concat(out)) : rej(new Error(`${tool} lỗi ${code}: ${Buffer.concat(err).toString().replace(/postgres(ql)?:\/\/\S+/g, "<db-url>").slice(0, 500)}`)));
    if (input) p.stdin.end(input); else p.stdin.end();
  });
}
function hasLocalTool(tool: string) {
  try { return spawnSync(tool, ["--version"], { stdio: "ignore" }).status === 0; } catch { return false; }
}

/** Sao lưu schema app (toàn bộ dữ liệu của ứng dụng; user Supabase Auth ẩn được tạo lại tự động khi cần). */
export async function createBackup(opts: { dir: string; key: string; clock: Clock; dbUrl: string }) {
  keyBuf(opts.key);
  mkdirSync(opts.dir, { recursive: true });
  const dump = await pgTool("pg_dump", ["--schema=app", "--format=custom", "--no-owner", "--no-privileges"], opts.dbUrl);
  const stamp = opts.clock.now().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const file = join(opts.dir, `yc-${stamp}.dump.enc`);
  writeFileSync(file, encryptBuffer(dump, opts.key), { mode: 0o600 });
  return file;
}

/**
 * Khôi phục vào database đích (chuỗi kết nối). Đích phải đã chạy migration (supabase db push / supabase start).
 * Dữ liệu schema app ở đích bị THAY THẾ. Sau đó BẮT BUỘC chạy purge. Xem docs/operations.md.
 */
export async function restoreBackup(opts: { file: string; key: string; targetUrl: string }) {
  const dump = decryptBuffer(readFileSync(opts.file), opts.key);
  // Đổi bản dump sang SQL (không cần kết nối), rồi nạp trong MỘT giao dịch: xóa dữ liệu cũ, tạm tắt kiểm tra
  // khóa ngoại/trigger (session_replication_role = replica — Supabase cho phép với role postgres) để thứ tự bảng không quan trọng.
  const sql = await pgTool("pg_restore", ["--data-only", "--schema=app", "--no-owner", "--file=-"], null, dump);
  const script = Buffer.concat([Buffer.from(
    "SET session_replication_role = replica;\n" +
    "DO $$ DECLARE t text; BEGIN FOR t IN SELECT tablename FROM pg_tables WHERE schemaname='app' LOOP EXECUTE format('TRUNCATE app.%I CASCADE', t); END LOOP; END $$;\n"),
    sql]);
  await pgTool("psql", ["-v", "ON_ERROR_STOP=1", "--single-transaction", "--quiet", "--file=-"], opts.targetUrl, script);
}
