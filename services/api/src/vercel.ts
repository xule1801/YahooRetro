// Vercel Function (Node.js): một hàm duy nhất phục vụ mọi đường dẫn /v1/* và /healthz.
// Fastify được dựng một lần cho mỗi instance và tái sử dụng giữa các request (kể cả request đồng thời).
import type { IncomingMessage, ServerResponse } from "node:http";
import { buildApp } from "./app.ts";
import { createDeps } from "./deps.ts";

let ready: ReturnType<typeof init> | null = null;
async function init() {
  const app = await buildApp(createDeps());
  await app.ready();
  return app;
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  ready ??= init().catch((e) => { ready = null; throw e; });
  let app;
  try { app = await ready; }
  catch (e) {
    console.error("init failed:", (e as Error).stack ?? (e as Error).message);
    res.statusCode = 500;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ error: { code: "INTERNAL", message: "Lỗi máy chủ" } }));
    return;
  }
  app.server.emit("request", req, res);
}
