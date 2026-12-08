// Băm mật khẩu argon2id (OWASP 2023 tối thiểu: m=19 MiB, t=2, p=1). Dùng WebAssembly (hash-wasm) thay vì module native
// để đóng gói một tệp duy nhất chạy trên Vercel Functions. Chuỗi kết quả theo định dạng PHC chuẩn ($argon2id$v=19$...).
import { argon2id, argon2Verify } from "hash-wasm";
import { randomBytes } from "node:crypto";

export function hashPassword(password: string): Promise<string> {
  return argon2id({
    password, salt: randomBytes(16), parallelism: 1, iterations: 2, memorySize: 19456, hashLength: 32, outputType: "encoded",
  });
}
export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try { return await argon2Verify({ password, hash }); } catch { return false; }
}
