// Lắp ráp phụ thuộc thật cho server local, Vercel Function và CLI.
import { loadConfig } from "./config.ts";
import { createPool } from "./db.ts";
import { createOtpSender } from "./otp.ts";
import { createSupabaseAuth } from "./supabase-auth.ts";
import { systemClock } from "./clock.ts";
import type { Deps } from "./app.ts";

export function createDeps(overrides: Partial<Deps> = {}): Deps {
  const config = loadConfig();
  const db = createPool(config.databaseUrl, { max: config.dbPoolMax, caCert: config.databaseCaCert });
  return { db, clock: systemClock, config, otp: createOtpSender(config, db), sbAuth: createSupabaseAuth(config.supabase), ...overrides };
}
