/** Chèn shim (script thường, chạy TRƯỚC script module của trang) và CSS di động. */
export function injectMobile(html) {
  if (!html.includes('<link rel="stylesheet" href="style.css">')) throw new Error("Không tìm thấy style.css trong trang renderer");
  return html.replace('<link rel="stylesheet" href="style.css">',
    '<script src="frame-shim.js"></script>\n<link rel="stylesheet" href="style.css">\n<link rel="stylesheet" href="mobile.css">');
}
