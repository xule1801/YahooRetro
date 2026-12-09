// Kết xuất renderer/logo.svg → assets/icon.png và renderer/logo-sleep.svg → assets/icon-sleep.png
// (256×256, nền trong suốt) để làm icon cửa sổ/taskbar và bản cài. icon-sleep: cửa sổ đăng nhập (chưa đăng nhập/đã đăng xuất).
// Chạy bằng Electron: node scripts/run-electron.js scripts/render-icon.cjs  (hoặc: npm run icon)
const { app, BrowserWindow } = require("electron");
const { readFileSync, writeFileSync, mkdirSync } = require("node:fs");
const { join } = require("node:path");

const root = join(__dirname, "..");
const page = (file) => {
  const svg = readFileSync(join(root, "renderer", file), "utf8").replace(/width="128" height="128"/, 'width="256" height="256"');
  return `<!doctype html><html><head><style>html,body{margin:0;padding:0;overflow:hidden;background:transparent}svg{display:block}</style></head><body>${svg}</body></html>`;
};
const JOBS = [["logo.svg", "assets/icon.png"], ["logo-sleep.svg", "assets/icon-sleep.png"]];

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 256, height: 256, show: false, transparent: true, frame: false, useContentSize: true, webPreferences: { offscreen: true } });
  mkdirSync(join(root, "assets"), { recursive: true });
  for (const [src, out] of JOBS) {
    await win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(page(src)));
    await new Promise((r) => setTimeout(r, 300));
    const img = await win.webContents.capturePage({ x: 0, y: 0, width: 256, height: 256 });
    const png = img.resize({ width: 256, height: 256 }).toPNG();
    writeFileSync(join(root, out), png);
    console.log(out, png.length, "byte");
  }
  app.quit();
});
