import { test } from "node:test";
import assert from "node:assert/strict";
import { tokenizeSmileys, Smileys, normalizeNick, NICK_PATTERN } from "../index.js";

const allCodes = Smileys.flatMap((s) => [s.code, ...(s.aliases ?? [])]);

test("54 smiley, id và mã (kể cả mã phụ) đều duy nhất", () => {
  assert.equal(Smileys.length, 54);
  assert.equal(new Set(Smileys.map((s) => s.id)).size, 54);
  assert.equal(new Set(allCodes).size, allCodes.length);
});
test("đủ các mã theo bảng tham chiếu, kèm mã cũ để tin nhắn cũ vẫn hiển thị", () => {
  for (const c of [":)", ":(", ";)", ":D", ";;)", ">:D<", ":-/", ":x", ':">', ":P", ":-*", "=((", ":-O", "X(", ":>", "B-)", ":-S", "#:-S",
    ">:)", ":((", ":))", ":|", "/:)", "=))", "O:-)", ":-B", "=;", ":-c", ":)]", "~X(", ":-h", ":-t", "8->", "I-)", "8-|", "L-)", ":-&",
    ":-$", "[-(", ":O)", "8-}", "<:-P", "(:|", "=P~", ":-?", "#-o", "=D>", ":-SS", "@-)", ":^o", ":-w", ":-<", ">:P", "<):)",
    ":X", ":O", ">:("]) assert.ok(allCodes.includes(c), c);
});
test("tokenizeSmileys ưu tiên mã dài nhất và giữ text", () => {
  const ids = (t) => tokenizeSmileys(t).filter((p) => p.type === "smiley").map((p) => p.id);
  assert.deepEqual(tokenizeSmileys("hi :(( bye :("), [
    { type: "text", text: "hi " }, { type: "smiley", id: "cry", code: ":((" },
    { type: "text", text: " bye " }, { type: "smiley", id: "sad", code: ":(" },
  ]);
  assert.deepEqual(ids(":-SS :-S :O) :-O :O >:D< =D> <):) :)] :))"), ["nailbite", "worried", "clown", "surprise", "surprise", "hug", "applause", "cowboy", "phone", "laugh"]);
  assert.deepEqual(tokenizeSmileys("không có"), [{ type: "text", text: "không có" }]);
});
test("mã bắt đầu bằng chữ/số không bị nhận nhầm khi dính liền sau chữ (MAX( , HI-), x8->)", () => {
  const ids = (t) => tokenizeSmileys(t).filter((p) => p.type === "smiley").map((p) => p.id);
  assert.deepEqual(ids("MAX(1,2) HI-) x8->"), []);
  assert.deepEqual(ids("X( I-) 8->"), ["angry", "sleepy", "daydream"]);
  assert.deepEqual(ids("chán X("), ["angry"]);
});
test("nick", () => {
  assert.equal(normalizeNick("Chi_En"), "chi_en");
  assert.ok(NICK_PATTERN.test("abc") && !NICK_PATTERN.test("ab") && !NICK_PATTERN.test("a".repeat(33)) && !NICK_PATTERN.test("tên"));
});

// ---------------------------------------------------------------- ảnh, kiểu chữ
import { imageInfo, fitWithin, cleanStyle, TextStyle, Media } from "../index.js";
import { fakePng, fakeJpeg } from "./fixtures.js";

test("imageInfo đọc đúng loại và kích thước PNG/JPEG, từ chối dữ liệu khác", () => {
  assert.deepEqual(imageInfo(fakePng(256, 256)), { mime: "image/png", width: 256, height: 256 });
  assert.deepEqual(imageInfo(fakeJpeg(640, 480)), { mime: "image/jpeg", width: 640, height: 480 });
  assert.deepEqual(imageInfo(fakeJpeg(1, 4000).buffer), { mime: "image/jpeg", width: 1, height: 4000 });
  assert.equal(imageInfo(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>")), null);
  assert.equal(imageInfo(new Uint8Array([0xff, 0xd8, 0xff, 0xd9])), null);
  assert.equal(imageInfo(fakePng(0, 10)), null);
  assert.equal(imageInfo(new Uint8Array(0)), null);
  // JPEG bị cắt cụt giữa chừng không làm treo/ném lỗi
  assert.equal(imageInfo(fakeJpeg(10, 10).slice(0, 22)), null);
});
test("fitWithin giữ tỉ lệ, không phóng to", () => {
  assert.deepEqual(fitWithin(1920, 1080, 640, 480), { width: 640, height: 360 });
  assert.deepEqual(fitWithin(1000, 3000, 640, 480), { width: 160, height: 480 });
  assert.deepEqual(fitWithin(300, 200, 640, 480), { width: 300, height: 200 });
  assert.equal(Media.IMAGE_MAX_WIDTH, 640); assert.equal(Media.IMAGE_MAX_HEIGHT, 480); assert.equal(Media.AVATAR_SIZE, 256);
});
test("cleanStyle chỉ giữ phông/cỡ/màu hợp lệ", () => {
  assert.deepEqual(cleanStyle({ font: "Arial", size: 12, color: "#FF0080", bold: true, italic: false, underline: true }),
    { font: "Arial", size: 12, color: "#ff0080", bold: true, underline: true });
  assert.deepEqual(cleanStyle({ font: "x; background:url(http://evil)", size: 999, color: "red", bold: "yes" }), null);
  assert.equal(cleanStyle(null), null);
  assert.equal(cleanStyle([1]), null);
  assert.ok(TextStyle.FONTS.includes(TextStyle.DEFAULT.font) && TextStyle.SIZES.includes(TextStyle.DEFAULT.size));
});
