// Chạy API như một tiến trình Node thường (máy dev/test). Trên Vercel dùng src/vercel.ts.
import { buildApp } from "./app.ts";
import { createDeps } from "./deps.ts";

const deps = createDeps();
const app = await buildApp(deps);
await app.listen({ port: deps.config.port, host: deps.config.host });
if (deps.config.smsProvider === "fake") app.log.warn("YC_SMS_PROVIDER=fake: OTP SMS chỉ ghi vào app.fake_sms_outbox, KHÔNG gửi thật. Không dùng ở môi trường thật.");

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, async () => {
    await app.close();
    await deps.db.end();
    process.exit(0);
  });
}
