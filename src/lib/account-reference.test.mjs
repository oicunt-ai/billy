import assert from "node:assert/strict";
import { test } from "node:test";
import { accountReference } from "./account-reference.ts";

test("account references are stable, opaque and bound to both account and tenant", () => {
  const key = Buffer.alloc(32, 7);
  const first = accountReference(key, "user-a", "tenant-a");
  assert.equal(first, accountReference(key, "user-a", "tenant-a"));
  assert.notEqual(first, accountReference(key, "user-b", "tenant-a"));
  assert.notEqual(first, accountReference(key, "user-a", "tenant-b"));
  assert.match(first, /^[A-Za-z0-9_-]{40,50}$/);
  assert.doesNotMatch(first, /user-a|tenant-a/);
});
