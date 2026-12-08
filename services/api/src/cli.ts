// Công cụ quản trị — chạy trên máy của quản trị viên, nối thẳng vào database Supabase bằng YC_DATABASE_URL
// (giữ bí mật như mật khẩu). Không có endpoint quản trị qua mạng.
import { parseArgs } from "node:util";
import { resolve } from "node:path";
import { normalizeNick, EventType } from "@yc/contracts";
import { withTx } from "./db.ts";
import { createDeps } from "./deps.ts";
import { notifyEvent } from "./realtime.ts";
import { systemClock } from "./clock.ts";
import { createInvite, listInvites, revokeInvite } from "./modules/invites.ts";
import { runPurge } from "./jobs/purge.ts";
import { createBackup, pruneBackups, restoreBackup, encryptBuffer, decryptBuffer } from "./backup.ts";

const HELP = `Zahu!Messenger — CLI quản trị
  invite create [--uses N] [--days D] [--note "..."]   Tạo mã mời (mặc định 1 lượt, 7 ngày)
  invite list                                           Liệt kê mã mời (chỉ 4 ký tự cuối)
  invite revoke <inviteId>                              Thu hồi mã mời
  user disable <nick> | user enable <nick>              Khóa/mở tài khoản (khóa: thu hồi mọi phiên)
  purge                                                 Chạy job xóa dữ liệu hết hạn ngay
  backup create                                         Tạo backup mã hóa + xóa bản quá hạn giữ
  backup prune                                          Chỉ xóa backup quá hạn giữ
  backup restore <file> --target-url <postgres-url>     Khôi phục schema app vào database đích (đã chạy migration)
  backup encrypt < dump > file.enc                      Mã hóa dữ liệu từ stdin
  backup decrypt < file.enc > dump                      Giải mã bản backup ra stdout
  sms-outbox                                            (Chỉ môi trường thử) xem SMS giả lập
`;

const [cmd, sub, ...rest] = process.argv.slice(2);

// Mã hóa/giải mã luồng dữ liệu (không cần DB): dùng khi máy chủ chạy bằng Docker, không cài Node ngoài host.
if (cmd === "backup" && (sub === "encrypt" || sub === "decrypt")) {
  const key = process.env.YC_BACKUP_KEY;
  if (!key) { console.error("Lỗi: thiếu YC_BACKUP_KEY"); process.exit(1); }
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  const input = Buffer.concat(chunks);
  if (!input.length) { console.error("Lỗi: stdin rỗng"); process.exit(1); }
  const output = sub === "encrypt" ? encryptBuffer(input, key) : decryptBuffer(input, key);
  process.stdout.write(output, () => process.exit(0));
  await new Promise(() => {}); // chờ ghi xong stdout rồi thoát trong callback
}

const deps = createDeps();
const { db, config } = deps;
const out = (o: unknown) => console.log(typeof o === "string" ? o : JSON.stringify(o, null, 2));

try {
  if (cmd === "invite" && sub === "create") {
    const { values } = parseArgs({ args: rest, options: { uses: { type: "string" }, days: { type: "string" }, note: { type: "string" } } });
    const inv = await createInvite(db, systemClock, {
      maxUses: Number(values.uses ?? config.inviteDefaultMaxUses), days: Number(values.days ?? config.inviteDefaultDays), note: values.note,
    });
    out({ ...inv, warning: "Mã chỉ hiển thị một lần. Gửi cho người được mời qua kênh riêng." });
  } else if (cmd === "invite" && sub === "list") {
    out(await listInvites(db));
  } else if (cmd === "invite" && sub === "revoke" && rest[0]) {
    out((await revokeInvite(db, systemClock, rest[0])) ? "Đã thu hồi" : "Không tìm thấy hoặc đã thu hồi");
  } else if (cmd === "user" && (sub === "disable" || sub === "enable") && rest[0]) {
    const u = (await db.query("SELECT u.id FROM app.nick_claims n JOIN app.users u ON u.id=n.user_id WHERE n.nick_lower=$1 AND n.kind='active'", [normalizeNick(rest[0])])).rows[0];
    if (!u) throw new Error("Không tìm thấy nick");
    await withTx(db, async (tx) => {
      const now = systemClock.now();
      await tx.query("UPDATE app.users SET disabled_at=$2 WHERE id=$1", [u.id, sub === "disable" ? now : null]);
      if (sub === "disable") {
        await tx.query("UPDATE app.sessions SET revoked_at=$2 WHERE user_id=$1 AND revoked_at IS NULL", [u.id, now]);
        await notifyEvent(tx, u.id, EventType.SESSION_REVOKED);
      }
    });
    if (sub === "disable") await deps.sbAuth.signOutAll(u.id).catch((e) => console.error("Cảnh báo: thu hồi phiên Supabase lỗi:", (e as Error).message));
    out(sub === "disable" ? "Đã khóa và ngắt mọi phiên" : "Đã mở khóa");
  } else if (cmd === "purge") {
    out(await runPurge(db, systemClock));
  } else if (cmd === "backup" && sub === "create") {
    if (!config.backupKey) throw new Error("Thiếu YC_BACKUP_KEY");
    const dir = resolve(config.backupDir);
    const file = await createBackup({ dir, key: config.backupKey, clock: systemClock, dbUrl: config.databaseUrl });
    out({ file, pruned: pruneBackups(dir, systemClock, config.backupRetentionDays) });
  } else if (cmd === "backup" && sub === "prune") {
    out({ pruned: pruneBackups(resolve(config.backupDir), systemClock, config.backupRetentionDays) });
  } else if (cmd === "backup" && sub === "restore" && rest[0]) {
    if (!config.backupKey) throw new Error("Thiếu YC_BACKUP_KEY");
    const { values, positionals } = parseArgs({ args: rest, allowPositionals: true, options: { "target-url": { type: "string" } } });
    if (!values["target-url"]) throw new Error("Cần --target-url <postgres-url>");
    await restoreBackup({ file: positionals[0], key: config.backupKey, targetUrl: values["target-url"] });
    out("Đã khôi phục. Bước tiếp theo BẮT BUỘC: chạy purge trên database đích trước khi phục vụ (xem docs/operations.md).");
  } else if (cmd === "sms-outbox") {
    if (config.smsProvider !== "fake") throw new Error("Chỉ dùng khi YC_SMS_PROVIDER=fake");
    out((await db.query("SELECT phone, body, created_at FROM app.fake_sms_outbox ORDER BY id DESC LIMIT 20")).rows);
  } else {
    out(HELP);
  }
} catch (e) {
  console.error("Lỗi:", (e as Error).message);
  process.exitCode = 1;
} finally {
  await db.end();
}
