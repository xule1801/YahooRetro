// Contracts v1 dùng chung client/server. Xem docs/contracts.md.
export const API_VERSION = 1;

export const ErrorCode = Object.freeze({
  INVALID_INPUT: "INVALID_INPUT",
  UNAUTHENTICATED: "UNAUTHENTICATED",
  FORBIDDEN: "FORBIDDEN",
  NOT_FOUND: "NOT_FOUND",
  INVITE_INVALID: "INVITE_INVALID",
  VERIFICATION_FAILED: "VERIFICATION_FAILED",
  NICK_UNAVAILABLE: "NICK_UNAVAILABLE",
  NICK_INVALID: "NICK_INVALID",
  RATE_LIMITED: "RATE_LIMITED",
  RECIPIENT_UNAVAILABLE: "RECIPIENT_UNAVAILABLE",
  NOT_FRIENDS: "NOT_FRIENDS",
  CONFLICT: "CONFLICT",
});

/** Mặc định đã được người dùng chấp thuận ngày 2026-11-19. Ghi đè bằng biến môi trường cùng tên. */
export const Defaults = Object.freeze({
  MESSAGE_TTL_DAYS: 30,
  BACKUP_RETENTION_DAYS: 7,
  INVITE_DEFAULT_DAYS: 7,
  INVITE_DEFAULT_MAX_USES: 1,
  NICK_MIN: 3,
  NICK_MAX: 32,
  NICK_HOLD_DAYS: 30,
  STATUS_MAX_CHARS: 140,
  BUZZ_TTL_SEC: 5,
  BUZZ_PAIR_INTERVAL_SEC: 10,
  OTP_TTL_MIN: 10,
  OTP_MAX_ATTEMPTS: 5,
  OTP_SEND_PER_HOUR: 5,
  LOGIN_MAX_FAILS_PER_15MIN: 10,
  SESSION_TTL_DAYS: 30,
  PRESENCE_TIMEOUT_SEC: 60, // Buzz: quá 60 giây không có nhịp tim → coi như offline (app.settings)
  PURGE_INTERVAL_MIN: 15,
});

export const NICK_PATTERN = /^[A-Za-z0-9_]{3,32}$/;

export const PresenceMode = Object.freeze({ ONLINE: "online", BUSY: "busy", AWAY: "away", INVISIBLE: "invisible" });

export const EventType = Object.freeze({
  FRIEND_REQUEST: "friend.request",
  FRIEND_ACCEPTED: "friend.accepted",
  FRIEND_REMOVED: "friend.removed",
  CONTACTS_CHANGED: "contacts.changed",
  NICK_CHANGED: "nick.changed",
  SESSION_REVOKED: "session.revoked",
});

/**
 * 54 smiley — mã gõ tắt theo quy ước phổ biến của ứng dụng chat cổ điển; HÌNH VẼ là của dự án
 * (apps/windows/renderer/smileys.js, vẽ mới bằng SVG). `aliases`: mã cũ vẫn được nhận để tin cũ hiển thị đúng.
 * Mã và id ổn định — không đổi sau khi phát hành.
 */
export const Smileys = Object.freeze([
  { code: ":)", id: "happy", label: "Vui" },
  { code: ":(", id: "sad", label: "Buồn" },
  { code: ";)", id: "wink", label: "Nháy mắt" },
  { code: ":D", id: "grin", label: "Cười toe" },
  { code: ";;)", id: "lashes", label: "Chớp mắt điệu đà" },
  { code: ">:D<", id: "hug", label: "Ôm chặt" },
  { code: ":-/", id: "confused", label: "Bối rối" },
  { code: ":x", id: "love", label: "Mê mẩn", aliases: [":X"] },
  { code: ':">', id: "blush", label: "Ngượng ngùng" },
  { code: ":P", id: "tongue", label: "Lè lưỡi", aliases: [":p"] },
  { code: ":-*", id: "kiss", label: "Hôn" },
  { code: "=((", id: "heartbreak", label: "Tan nát cõi lòng" },
  { code: ":-O", id: "surprise", label: "Ngạc nhiên", aliases: [":O"] },
  { code: "X(", id: "angry", label: "Giận", aliases: [">:("] },
  { code: ":>", id: "smug", label: "Tự mãn" },
  { code: "B-)", id: "cool", label: "Ngầu" },
  { code: ":-S", id: "worried", label: "Lo lắng" },
  { code: "#:-S", id: "whew", label: "Phù, thoát rồi!" },
  { code: ">:)", id: "devil", label: "Quỷ sứ" },
  { code: ":((", id: "cry", label: "Khóc" },
  { code: ":))", id: "laugh", label: "Cười lớn" },
  { code: ":|", id: "straight", label: "Mặt lạnh" },
  { code: "/:)", id: "eyebrow", label: "Nhướng mày" },
  { code: "=))", id: "rofl", label: "Cười lăn lộn" },
  { code: "O:-)", id: "angel", label: "Thiên thần" },
  { code: ":-B", id: "nerd", label: "Mọt sách" },
  { code: "=;", id: "talkhand", label: "Nói với bàn tay" },
  { code: ":-c", id: "callme", label: "Gọi cho tớ" },
  { code: ":)]", id: "phone", label: "Đang nghe điện thoại" },
  { code: "~X(", id: "witsend", label: "Hết chịu nổi" },
  { code: ":-h", id: "wave", label: "Vẫy tay" },
  { code: ":-t", id: "timeout", label: "Tạm dừng" },
  { code: "8->", id: "daydream", label: "Mơ mộng" },
  { code: "I-)", id: "sleepy", label: "Buồn ngủ" },
  { code: "8-|", id: "rolleyes", label: "Đảo mắt" },
  { code: "L-)", id: "loser", label: "Thua rồi" },
  { code: ":-&", id: "sick", label: "Ốm" },
  { code: ":-$", id: "secret", label: "Đừng nói với ai" },
  { code: "[-(", id: "silent", label: "Không thèm nói" },
  { code: ":O)", id: "clown", label: "Chú hề" },
  { code: "8-}", id: "silly", label: "Ngớ ngẩn" },
  { code: "<:-P", id: "party", label: "Tiệc tùng" },
  { code: "(:|", id: "yawn", label: "Ngáp" },
  { code: "=P~", id: "drool", label: "Thèm chảy nước miếng" },
  { code: ":-?", id: "thinking", label: "Suy nghĩ" },
  { code: "#-o", id: "doh", label: "Ôi trời ơi!" },
  { code: "=D>", id: "applause", label: "Vỗ tay" },
  { code: ":-SS", id: "nailbite", label: "Cắn móng tay" },
  { code: "@-)", id: "hypno", label: "Bị thôi miên" },
  { code: ":^o", id: "liar", label: "Nói dối" },
  { code: ":-w", id: "waiting", label: "Chờ mãi" },
  { code: ":-<", id: "sigh", label: "Thở dài" },
  { code: ">:P", id: "phbbt", label: "Lêu lêu" },
  { code: "<):)", id: "cowboy", label: "Cao bồi" },
]);

const SMILEY_CODES = Smileys.flatMap((s) => [s.code, ...(s.aliases ?? [])].map((code) => ({ code, id: s.id })))
  .sort((a, b) => b.code.length - a.code.length);
const isWordChar = (ch) => !!ch && /[\p{L}\p{N}]/u.test(ch);

/**
 * Tách văn bản thành các phần text/smiley. Ưu tiên mã dài nhất. Mã bắt đầu bằng chữ/số (X(, I-), 8->, L-), B-))
 * không được nhận khi dính liền sau một chữ/số (tránh "MAX(" hay "HI-)" thành smiley). Thuần, không phụ thuộc DOM.
 */
export function tokenizeSmileys(text) {
  const out = [];
  let buf = "";
  for (let i = 0; i < text.length; ) {
    const hit = SMILEY_CODES.find((s) => text.startsWith(s.code, i) && !(isWordChar(s.code[0]) && isWordChar(text[i - 1])));
    if (hit) {
      if (buf) { out.push({ type: "text", text: buf }); buf = ""; }
      out.push({ type: "smiley", id: hit.id, code: hit.code });
      i += hit.code.length;
    } else { buf += text[i]; i++; }
  }
  if (buf) out.push({ type: "text", text: buf });
  return out;
}

/** Chuẩn hóa nick để so sánh không phân biệt hoa/thường. */
export const normalizeNick = (nick) => String(nick).toLowerCase();


// ---------------------------------------------------------------- Ảnh đại diện, ảnh trong chat, kiểu chữ, cuộc gọi

/** Giới hạn ảnh. Client tự thu nhỏ trước khi gửi; server kiểm tra lại kích thước thật đọc từ header ảnh. */
export const Media = Object.freeze({
  AVATAR_SIZE: 256,            // ảnh đại diện luôn là 256×256
  AVATAR_MAX_BYTES: 200_000,
  IMAGE_MAX_WIDTH: 640,        // ảnh gửi trong chat tối đa 640×480 (giữ tỉ lệ)
  IMAGE_MAX_HEIGHT: 480,
  IMAGE_MAX_BYTES: 400_000,
  CAPTION_MAX_CHARS: 500,
  CALL_SIGNAL_MAX_BYTES: 16_000,
});

/**
 * Đọc loại và kích thước ảnh từ header (JPEG/PNG). Không giải mã điểm ảnh.
 * Trả về null nếu không phải JPEG/PNG hợp lệ. Thuần, chạy được ở Node, trình duyệt và Electron.
 */
export function imageInfo(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes ?? []);
  const n = b.length;
  // PNG: chữ ký 8 byte, rồi chunk IHDR (rộng/cao 4 byte big-endian)
  if (n >= 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a
      && b[12] === 0x49 && b[13] === 0x48 && b[14] === 0x44 && b[15] === 0x52) {
    const width = ((b[16] << 24) | (b[17] << 16) | (b[18] << 8) | b[19]) >>> 0;
    const height = ((b[20] << 24) | (b[21] << 16) | (b[22] << 8) | b[23]) >>> 0;
    return width > 0 && height > 0 ? { mime: "image/png", width, height } : null;
  }
  // JPEG: SOI rồi duyệt marker tới SOFn (C0–CF trừ C4 DHT, C8 JPG, CC DAC)
  if (n >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 3 < n) {
      if (b[i] !== 0xff) return null;
      const m = b[i + 1];
      if (m === 0xff) { i++; continue; }                  // byte đệm
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; } // marker không có độ dài
      if (m === 0xd9 || m === 0xda) return null;          // hết ảnh / bắt đầu dữ liệu mà chưa thấy SOF
      const len = (b[i + 2] << 8) | b[i + 3];
      if (len < 2) return null;
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
        if (i + 8 >= n) return null;
        const height = (b[i + 5] << 8) | b[i + 6], width = (b[i + 7] << 8) | b[i + 8];
        return width > 0 && height > 0 ? { mime: "image/jpeg", width, height } : null;
      }
      i += 2 + len;
    }
  }
  return null;
}

/** Kích thước mới để ảnh nằm trọn trong khung maxW×maxH, giữ tỉ lệ; không phóng to ảnh nhỏ. */
export function fitWithin(width, height, maxW, maxH) {
  const k = Math.min(1, maxW / width, maxH / height);
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

/** Phông chữ và cỡ chữ cho phép (phông có sẵn trên Windows). Người nhận chỉ hiển thị giá trị trong danh sách này. */
export const TextStyle = Object.freeze({
  FONTS: Object.freeze(["Arial", "Tahoma", "Segoe UI", "Verdana", "Times New Roman", "Georgia", "Courier New", "Comic Sans MS", "Trebuchet MS"]),
  SIZES: Object.freeze([8, 9, 10, 11, 12, 14, 16, 18, 20, 24]),
  DEFAULT: Object.freeze({ font: "Segoe UI", size: 10, color: "#000000", bold: false, italic: false, underline: false }),
});

/**
 * Chuẩn hóa kiểu chữ (dữ liệu từ máy khác không được tin): chỉ giữ phông/cỡ trong danh sách, màu #rrggbb, cờ boolean.
 * Trả về null nếu không có gì hợp lệ.
 */
export function cleanStyle(s) {
  if (!s || typeof s !== "object" || Array.isArray(s)) return null;
  const out = {};
  if (TextStyle.FONTS.includes(s.font)) out.font = s.font;
  if (TextStyle.SIZES.includes(s.size)) out.size = s.size;
  if (typeof s.color === "string" && /^#[0-9a-fA-F]{6}$/.test(s.color)) out.color = s.color.toLowerCase();
  for (const k of ["bold", "italic", "underline"]) if (s[k] === true) out[k] = true;
  return Object.keys(out).length ? out : null;
}

/** Loại tín hiệu cuộc gọi (WebRTC) đi qua server. Nội dung SDP/ICE không lưu lại. */
export const CallSignal = Object.freeze(["invite", "accept", "decline", "cancel", "busy", "end", "ice"]);
