// Ảnh đại diện và ảnh gửi trong chat. Client đã thu nhỏ ảnh (avatar 256×256, ảnh chat ≤ 640×480);
// server KHÔNG tin client: đọc lại loại/kích thước thật từ header ảnh và từ chối nếu sai.
import { z } from "zod";
import { EventType, Media, imageInfo } from "@yc/contracts";
import type { FastifyInstance } from "fastify";
import type { Deps } from "../app.ts";
import { withTx } from "../db.ts";
import { AppError } from "../errors.ts";
import { notifyEvent } from "../realtime.ts";
import { authenticate } from "./accounts.ts";

const UserParam = z.object({ userId: z.uuid() });
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** base64 → Buffer, kiểm tra giới hạn trước khi giải mã (chuỗi base64 dài hơn ~4/3 số byte). */
function decodeImage(data: string, maxBytes: number) {
  if (!data || data.length > Math.ceil(maxBytes / 3) * 4 + 4 || !BASE64.test(data)) throw new AppError("INVALID_INPUT", { message: "Ảnh không hợp lệ" });
  const buf = Buffer.from(data, "base64");
  if (!buf.length || buf.length > maxBytes) throw new AppError("INVALID_INPUT", { message: "Ảnh quá lớn" });
  const info = imageInfo(buf);
  if (!info) throw new AppError("INVALID_INPUT", { message: "Chỉ nhận ảnh JPEG hoặc PNG" });
  return { buf, info };
}
/** Phiên bản ảnh đại diện = thời điểm cập nhật (ms). Client dùng làm khóa cache. */
export const avatarVersion = (d: Date | null | undefined) => (d ? String(d.getTime()) : null);

export function mediaRoutes(app: FastifyInstance, deps: Deps) {
  const { db, clock } = deps;
  const imageBodyLimit = Math.ceil(Media.IMAGE_MAX_BYTES / 3) * 4 + 16 * 1024;

  // ---------------- Ảnh đại diện ----------------
  app.put("/v1/me/avatar", { bodyLimit: Math.ceil(Media.AVATAR_MAX_BYTES / 3) * 4 + 4096 }, async (req) => {
    const me = await authenticate(deps, req);
    const b = z.object({ data: z.string() }).parse(req.body);
    const { buf, info } = decodeImage(b.data, Media.AVATAR_MAX_BYTES);
    if (info.width !== Media.AVATAR_SIZE || info.height !== Media.AVATAR_SIZE) {
      throw new AppError("INVALID_INPUT", { message: `Ảnh đại diện phải là ${Media.AVATAR_SIZE}×${Media.AVATAR_SIZE}` });
    }
    const now = clock.now();
    await withTx(db, async (tx) => {
      await tx.query(`INSERT INTO app.avatars(user_id, mime, data, updated_at) VALUES ($1,$2,$3,$4)
        ON CONFLICT (user_id) DO UPDATE SET mime=EXCLUDED.mime, data=EXCLUDED.data, updated_at=EXCLUDED.updated_at`, [me.userId, info.mime, buf, now]);
      await notifyFriends(tx, me.userId);
    });
    return { avatarVersion: avatarVersion(now) };
  });

  app.delete("/v1/me/avatar", async (req, reply) => {
    const me = await authenticate(deps, req);
    await withTx(db, async (tx) => {
      const r = await tx.query("DELETE FROM app.avatars WHERE user_id=$1", [me.userId]);
      if (r.rowCount) await notifyFriends(tx, me.userId);
    });
    return reply.code(204).send();
  });

  // Chỉ xem được ảnh của chính mình hoặc của bạn bè. Không có ảnh / không có quyền: cùng một lỗi 404.
  app.get("/v1/users/:userId/avatar", async (req) => {
    const me = await authenticate(deps, req);
    const { userId } = UserParam.parse(req.params);
    const { rows } = await db.query(
      `SELECT a.mime, a.data, a.updated_at FROM app.avatars a
       WHERE a.user_id=$1 AND ($1=$2 OR EXISTS (SELECT 1 FROM app.friendships f WHERE f.user_id=$2 AND f.friend_id=$1))`, [userId, me.userId]);
    if (!rows[0]) throw new AppError("NOT_FOUND");
    return { mime: rows[0].mime, data: (rows[0].data as Buffer).toString("base64"), avatarVersion: avatarVersion(rows[0].updated_at) };
  });

  // ---------------- Ảnh trong chat ----------------
  // Đi qua API (không qua RPC) để server kiểm tra được kích thước thật của ảnh trước khi lưu.
  // Cùng lõi app.deliver_message với tin văn bản: chống trùng theo originId, chỉ bạn bè, phát Realtime.
  app.post("/v1/messages/image", { bodyLimit: imageBodyLimit }, async (req, reply) => {
    const me = await authenticate(deps, req);
    const b = z.object({
      toUserId: z.uuid(), originId: z.string().min(1).max(64), data: z.string(),
      caption: z.string().max(Media.CAPTION_MAX_CHARS).optional(),
    }).parse(req.body);
    const { buf, info } = decodeImage(b.data, Media.IMAGE_MAX_BYTES);
    if (info.width > Media.IMAGE_MAX_WIDTH || info.height > Media.IMAGE_MAX_HEIGHT) {
      throw new AppError("INVALID_INPUT", { message: `Ảnh tối đa ${Media.IMAGE_MAX_WIDTH}×${Media.IMAGE_MAX_HEIGHT}` });
    }
    const meta = { mime: info.mime, width: info.width, height: info.height, bytes: buf.length };
    try {
      const { rows } = await db.query("SELECT app.deliver_message($1,$2,$3,$4,'image',NULL,$5::jsonb,$6) AS r",
        [me.userId, b.toUserId, b.originId, b.caption ?? "", JSON.stringify(meta), buf]);
      return reply.code(201).send(rows[0].r);
    } catch (e) {
      const msg = (e as Error).message;
      if (msg === "NOT_FRIENDS") throw new AppError("NOT_FRIENDS");
      if (msg === "INVALID_INPUT") throw new AppError("INVALID_INPUT");
      throw e;
    }
  });
}

async function notifyFriends(tx: Parameters<typeof notifyEvent>[0], userId: string) {
  const { rows } = await tx.query("SELECT friend_id FROM app.friendships WHERE user_id=$1", [userId]);
  for (const r of rows) await notifyEvent(tx, r.friend_id, EventType.CONTACTS_CHANGED);
}
