import { createHmac, hkdfSync } from "node:crypto";

/** A stable, BILLY-specific pseudonym for binding transient UI state to an account. */
export function accountReference(key: Uint8Array, userId: string, tenantId: string) {
  const referenceKey = Buffer.from(hkdfSync("sha256", key, "billy-account-reference", "v1", 32));
  return createHmac("sha256", referenceKey)
    .update("account-and-tenant\0")
    .update(userId)
    .update("\0")
    .update(tenantId)
    .digest("base64url");
}
