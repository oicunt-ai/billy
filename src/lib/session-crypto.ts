import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

export const opaqueId = () => randomBytes(32).toString("base64url");
export const digest = (value: string) => createHash("sha256").update(value).digest("hex");
export const isOpaque = (value?: string): value is string => Boolean(value && /^[A-Za-z0-9_-]{43}$/.test(value));

export function seal(value: unknown, key: Buffer, binding: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from("billy:v1:" + binding));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
  return "v1." + Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64url");
}

export function unseal<T>(value: string, key: Buffer, binding: string): T {
  if (!value.startsWith("v1.")) throw new Error("Unsupported session key version");
  const bytes = Buffer.from(value.slice(3), "base64url");
  const cipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
  cipher.setAuthTag(bytes.subarray(12, 28));
  cipher.setAAD(Buffer.from("billy:v1:" + binding));
  return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString("utf8")) as T;
}
