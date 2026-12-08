// Tác vụ 5: backup mã hóa, giữ tối đa 7 ngày, khôi phục và lọc tin hết hạn trước khi phục vụ.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, utimesSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { encryptBuffer, decryptBuffer, pruneBackups, createBackup, restoreBackup } from "../src/backup.ts";
import { runPurge } from "../src/jobs/purge.ts";
import { FakeClock, DAY, systemClock } from "../src/clock.ts";
import { dbUrl, resetDb } from "./helpers.ts";
import { createPool } from "../src/db.ts";

const key = randomBytes(32).toString("hex");
let dir: string;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "yc-backup-")); });
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

describe("mã hóa backup", () => {
  it("giải mã được bằng đúng khóa; sai khóa hoặc sửa 1 byte đều bị từ chối", () => {
    const data = Buffer.from("nội dung bí mật ".repeat(100));
    const enc = encryptBuffer(data, key);
    expect(enc.includes(Buffer.from("nội dung bí mật"))).toBe(false);
    expect(decryptBuffer(enc, key).equals(data)).toBe(true);
    expect(() => decryptBuffer(enc, randomBytes(32).toString("hex"))).toThrow();
    const tampered = Buffer.from(enc); tampered[tampered.length - 20] ^= 1;
    expect(() => decryptBuffer(tampered, key)).toThrow();
    expect(() => encryptBuffer(data, "ngắn")).toThrow();
  });
});

describe("thời hạn giữ backup", () => {
  it("xóa bản cũ hơn 7 ngày, giữ bản mới; không đụng tệp khác", () => {
    const clock = new FakeClock(Date.UTC(2026, 10, 20));
    const mk = (name: string, ageDays: number) => {
      const p = join(dir, name); writeFileSync(p, "x");
      const t = (clock.now().getTime() - ageDays * DAY) / 1000; utimesSync(p, t, t);
    };
    mk("yc-20261110T000000Z.dump.enc", 10);
    mk("yc-20261113T000000Z.dump.enc", 7.01);
    mk("yc-20261114T000000Z.dump.enc", 6);
    mk("ghi-chu.txt", 30);
    const removed = pruneBackups(dir, clock, 7);
    expect(removed.sort()).toEqual(["yc-20261110T000000Z.dump.enc", "yc-20261113T000000Z.dump.enc"]);
    expect(readdirSync(dir).sort()).toEqual(["ghi-chu.txt", "yc-20261114T000000Z.dump.enc"]);
  });
});

describe("backup → khôi phục", () => {
  it("bản dump (schema app) được mã hóa; khôi phục rồi purge: còn tin trong hạn, không còn tin quá hạn", async () => {
    await resetDb();
    const db = createPool(dbUrl());
    try {
      const [u1, u2] = [randomUUID(), randomUUID()];
      for (const [id, nick] of [[u1, "backup_a"], [u2, "backup_b"]]) {
        await db.query("INSERT INTO app.users(id, nick, email, password_hash, created_at, password_changed_at) VALUES ($1,$2,$3,'x',now(),now())", [id, nick, nick + "@example.test"]);
      }
      const ins = (body: string, days: number) => db.query(
        "INSERT INTO app.messages(sender_id, recipient_id, origin_id, body, created_at) VALUES ($1,$2,$3,$4, now() - make_interval(days => $5))",
        [u1, u2, randomUUID(), body, days]);
      await ins("tin-còn-hạn", 29); await ins("tin-quá-hạn", 31);

      const file = await createBackup({ dir, key, clock: systemClock, dbUrl: dbUrl() });
      expect(readFileSync(file).includes(Buffer.from("tin-còn-hạn"))).toBe(false);

      await resetDb(); // mất dữ liệu
      expect((await db.query("SELECT count(*)::int AS n FROM app.messages")).rows[0].n).toBe(0);
      await restoreBackup({ file, key, targetUrl: dbUrl() });
      expect((await db.query("SELECT body FROM app.messages ORDER BY body")).rows.map((r) => r.body)).toEqual(["tin-còn-hạn", "tin-quá-hạn"]);
      const res = await runPurge(db, systemClock);
      expect(res.ok).toBe(true);
      expect((await db.query("SELECT body FROM app.messages")).rows.map((r) => r.body)).toEqual(["tin-còn-hạn"]);
      expect((await db.query("SELECT nick FROM app.users ORDER BY nick")).rows.map((r) => r.nick)).toEqual(["backup_a", "backup_b"]);
    } finally { await db.end(); }
  }, 180000);
});
