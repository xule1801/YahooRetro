// Ảnh giả lập tối thiểu (chỉ phần header) để kiểm thử bộ đọc kích thước ảnh ở client và server.
export function fakePng(width, height, extra = 64) {
  const b = new Uint8Array(33 + extra);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const dv = new DataView(b.buffer);
  dv.setUint32(16, width); dv.setUint32(20, height);
  b[24] = 8; b[25] = 6;
  return b;
}
export function fakeJpeg(width, height, extra = 64) {
  const app0 = [0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00];
  const sof = [0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 255, width >> 8, width & 255, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
  const b = new Uint8Array(2 + app0.length + sof.length + extra + 2);
  b.set([0xff, 0xd8], 0); b.set(app0, 2); b.set(sof, 2 + app0.length);
  b.set([0xff, 0xd9], b.length - 2);
  return b;
}
