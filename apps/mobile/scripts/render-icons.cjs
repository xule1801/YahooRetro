// Kết xuất icon + màn hình chờ cho Android/iOS từ logo gốc của dự án (apps/windows/renderer/logo.svg).
// Chạy bằng Electron của bản Windows: npm run icons -w apps/mobile
const { app, BrowserWindow } = require("electron");
const { readFileSync, writeFileSync, readdirSync, existsSync, rmSync } = require("node:fs");
const { join } = require("node:path");
const { tmpdir } = require("node:os");

const ROOT = join(__dirname, "..");
const SVG = readFileSync(join(ROOT, "../windows/renderer/logo.svg"), "utf8").replace(/width="128" height="128"/, 'width="100%" height="100%"');
const RES = join(ROOT, "android/app/src/main/res");
const IOS = join(ROOT, "ios/App/App/Assets.xcassets");
const BG = "#ffffff", SPLASH_BG = "#f8f4fd";

/** w×h, nền bg (null = trong suốt), logo chiếm `scale` cạnh ngắn, round = cắt tròn. */
const page = ({ w, h, bg, scale, round }) => {
  const s = Math.round(Math.min(w, h) * scale);
  return `<!doctype html><html><head><style>html,body{margin:0;width:${w}px;height:${h}px;overflow:hidden;background:transparent}
  .bg{position:absolute;inset:0;background:${bg ?? "transparent"};${round ? "border-radius:50%;" : ""}}
  .logo{position:absolute;left:${(w - s) / 2}px;top:${(h - s) / 2}px;width:${s}px;height:${s}px}
  .logo svg{display:block;width:100%;height:100%}</style></head><body><div class="bg"></div><div class="logo">${SVG}</div></body></html>`;
};

const jobs = [];
const DENS = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
for (const [d, k] of Object.entries(DENS)) {
  jobs.push([`${RES}/mipmap-${d}/ic_launcher.png`, { w: 48 * k, h: 48 * k, bg: BG, scale: 0.84 }]);
  jobs.push([`${RES}/mipmap-${d}/ic_launcher_round.png`, { w: 48 * k, h: 48 * k, bg: BG, scale: 0.74, round: true }]);
  // Biểu tượng thích ứng (Android 8+): vùng an toàn là hình tròn 66/108 ở giữa.
  jobs.push([`${RES}/mipmap-${d}/ic_launcher_foreground.png`, { w: 108 * k, h: 108 * k, bg: null, scale: 0.6 }]);
}
for (const dir of readdirSync(RES).filter((x) => x.startsWith("drawable"))) {
  const f = join(RES, dir, "splash.png");
  if (!existsSync(f)) continue;
  const b = readFileSync(f); // kích thước lấy từ header PNG của ảnh mẫu
  const w = b.readUInt32BE(16), h = b.readUInt32BE(20);
  jobs.push([f, { w, h, bg: SPLASH_BG, scale: 0.32 }]);
}
jobs.push([`${IOS}/AppIcon.appiconset/AppIcon-512@2x.png`, { w: 1024, h: 1024, bg: BG, scale: 0.84 }]);
for (const n of ["splash-2732x2732.png", "splash-2732x2732-1.png", "splash-2732x2732-2.png"]) {
  jobs.push([`${IOS}/Splash.imageset/${n}`, { w: 2732, h: 2732, bg: SPLASH_BG, scale: 0.2 }]);
}

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  process.on("unhandledRejection", (e) => { console.error(e); app.exit(1); });
  const win = new BrowserWindow({ width: 400, height: 400, show: false, transparent: true, frame: false, useContentSize: true, enableLargerThanScreen: true, webPreferences: { offscreen: true } });
  let i = 0;
  for (const [out, opt] of jobs) {
    win.setContentSize(opt.w, opt.h);
    const tmp = join(tmpdir(), `zahu-icon-${process.pid}-${i++}.html`);
    writeFileSync(tmp, page(opt));
    await win.loadFile(tmp);
    await new Promise((r) => setTimeout(r, 200));
    let img = await win.webContents.capturePage({ x: 0, y: 0, width: opt.w, height: opt.h });
    if (img.getSize().width !== opt.w || img.getSize().height !== opt.h) img = img.resize({ width: opt.w, height: opt.h });
    writeFileSync(out, img.toPNG());
    rmSync(tmp, { force: true });
    console.log(out.replace(ROOT, "."), `${opt.w}×${opt.h}`, img.getSize().width === opt.w ? "" : "(đã co giãn)");
  }
  app.quit();
});
