import assert from "node:assert/strict";
import { test } from "node:test";
import { clearIdentityDraft, IDENTITY_DRAFT_KEY, IDENTITY_DRAFT_TTL_MS, saveIdentityDraft, takeIdentityDraft } from "./identity-draft.ts";

function storage() {
  const values = new Map();
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key), values };
}

test("reauthorization draft is short-lived, tab-scoped, single-use and account-bound", () => {
  const store = storage();
  saveIdentityDraft(store, "account-a", "unsent draft", 1000);
  assert.equal(takeIdentityDraft(store, "account-a", 1001), "unsent draft");
  assert.equal(takeIdentityDraft(store, "account-a", 1002), "");
  saveIdentityDraft(store, "account-a", "private draft", 1000);
  assert.equal(takeIdentityDraft(store, "account-b", 1001), "");
  assert.equal(store.getItem(IDENTITY_DRAFT_KEY), null);
});

test("expired, malformed, oversized, empty and explicitly cleared drafts are discarded", () => {
  const store = storage();
  saveIdentityDraft(store, "account-a", "old", 1000);
  assert.equal(takeIdentityDraft(store, "account-a", 1000 + IDENTITY_DRAFT_TTL_MS), "");
  store.setItem(IDENTITY_DRAFT_KEY, "not-json");
  assert.equal(takeIdentityDraft(store, "account-a"), "");
  saveIdentityDraft(store, "account-a", "x".repeat(8001));
  assert.equal(store.getItem(IDENTITY_DRAFT_KEY), null);
  saveIdentityDraft(store, "account-a", "draft");
  clearIdentityDraft(store);
  assert.equal(takeIdentityDraft(store, "account-a"), "");
});
