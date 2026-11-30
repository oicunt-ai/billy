import assert from "node:assert/strict";
import { test } from "node:test";
import { identityEntryCopy } from "./identity-entry-state.ts";

test("Identity entry offers OICUNT SSO without BILLY credential collection", () => {
  const copy = identityEntryCopy("required");
  assert.match(copy.title, /Sign in to BILLY/);
  assert.match(copy.description, /password is entered only on OICUNT Accounts/);
});

test("reauthorization explains central SSO and outages do not claim sign-out", () => {
  const reauth = identityEntryCopy("required", null, true);
  assert.match(reauth.description, /short-lived BILLY session has expired/);
  assert.match(reauth.description, /active Accounts session can take you straight back/);
  const outage = identityEntryCopy("unavailable");
  assert.match(outage.description, /Your account has not been signed out/);
});

test("local and centralized sign-out outcomes are distinct", () => {
  assert.match(identityEntryCopy("required", "product-signed-out").message, /OICUNT Accounts session remains active/);
  assert.match(identityEntryCopy("required", "signed-out").message, /signed out of OICUNT Accounts and BILLY/);
  assert.match(identityEntryCopy("required", "sign-out-unconfirmed").message, /could not be confirmed/);
});
