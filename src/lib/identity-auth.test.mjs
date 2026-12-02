import assert from "node:assert/strict";
import { test } from "node:test";
import { randomBytes } from "node:crypto";
import { SignJWT, generateKeyPair, exportJWK } from "jose";
import { authProfile } from "./auth-profile.ts";
import { identityConfig } from "./identity-config.ts";
import { IdentityAccessTokenVerifier } from "./identity-token.ts";
import { sessionStream } from "./session-stream.ts";
import { digest, opaqueId, seal, unseal } from "./session-crypto.ts";
import { IdentityAuth } from "./identity-auth.ts";
import { listConversations } from "./gateway-chat.ts";
import { fetchModelCatalog } from "./gateway-models.ts";

test("deployed environments require Identity, with no development fallback", () => {
  for (const env of [{ NODE_ENV: "production" }, { NODE_ENV: "staging" }, { VERCEL_ENV: "preview" }]) {
    assert.throws(() => authProfile(env));
    assert.throws(() => authProfile({ ...env, BILLY_AUTH_PROFILE: "development" }));
    assert.equal(authProfile({ ...env, BILLY_AUTH_PROFILE: "identity" }), "identity");
  }
  assert.equal(authProfile({ NODE_ENV: "development" }), "development");
  assert.throws(() => identityConfig({ NODE_ENV: "production", BILLY_AUTH_PROFILE: "identity" }), /BILLY_PUBLIC_ORIGIN/);
});

test("opaque IDs and row-bound sealed records reject corruption and row swaps", () => {
  const key = randomBytes(32);
  const id = opaqueId();
  const other = opaqueId();
  assert.match(id, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(digest(id), digest(other));
  const session = { access: "synthetic bearer", idToken: "synthetic hint" };
  const sealed = seal(session, key, "session" + digest(id));
  assert.match(sealed, /^v1\./);
  assert.ok(!sealed.includes(session.access));
  assert.deepEqual(unseal(sealed, key, "session" + digest(id)), session);
  assert.throws(() => unseal(sealed, key, "session" + digest(other)));
  assert.throws(() => unseal(sealed, randomBytes(32), "session" + digest(id)));
  assert.throws(() => unseal("v2." + sealed.slice(3), key, "session" + digest(id)));
});

test("strict BILLY access profile checks issuer, purpose, audience, binding and lifetime", async () => {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const issuer = "https://accounts.example.test/api/auth";
  const resource = "https://gateway.example.test";
  const userInfoAudience = issuer + "/oauth2/userinfo";
  const clientId = "synthetic-client";
  const jwk = { ...(await exportJWK(publicKey)), kid: "fixture", use: "sig" };
  let fetches = 0;
  const iat = 1_800_000_000;
  const verifier = new IdentityAccessTokenVerifier(
    { issuer, jwksUri: issuer + "/jwks", resource, userInfoAudience, clientId, deniedKids: [] },
    async (url, init) => {
      fetches++;
      assert.equal(url, issuer + "/jwks");
      assert.equal(init.redirect, "error");
      return Response.json({ keys: [jwk] });
    }, () => iat * 1000,
  );
  const payload = { iss: issuer, aud: [resource, userInfoAudience], azp: clientId,
    client_id: clientId, sub: "15b70ea6-042b-445b-9298-59338bc7fe03",
    tenant_id: "a5138820-4965-4519-a4f4-b7e050dc54f0", sid: "synthetic-session",
    product_id: "billy", permissions: ["ai:use"], iat, exp: iat + 300 };
  const signed = (patch = {}, typ = "at+jwt") => new SignJWT({ ...payload, ...patch })
    .setProtectedHeader({ alg: "RS256", kid: "fixture", typ }).sign(privateKey);
  assert.equal((await verifier.verifyToken(await signed())).tenantId, payload.tenant_id);
  await assert.rejects(verifier.verifyToken(await signed({}, "JWT")));
  for (const patch of [{ iss: "https://other.example.test" }, { aud: [resource, resource] },
    { client_id: "other-client" }, { sid: "" }, { tenantId: payload.tenant_id },
    { cnf: {} }, { exp: iat + 301 }, { permissions: ["admin"] }]) {
    await assert.rejects(verifier.verifyToken(await signed(patch)));
  }
  assert.equal(fetches, 1);
});

test("stream expiry aborts upstream and drops subsequent protected bytes", async () => {
  let cancelled = false;
  const guard = sessionStream(new AbortController().signal, Date.now() + 25, async () => {});
  const reader = guard.wrap(new ReadableStream({ cancel() { cancelled = true; } })).getReader();
  await assert.rejects(reader.read(), /Protected stream interrupted/);
  assert.ok(guard.signal.aborted);
  assert.ok(cancelled);
});

test("failed periodic liveness check cancels an otherwise unexpired stream", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let calls = 0;
  let cancelled = false;
  const guard = sessionStream(new AbortController().signal, Date.now() + 300_000, async () => {
    calls++;
    throw Error("Session revoked");
  });
  const reader = guard.wrap(new ReadableStream({ cancel() { cancelled = true; } })).getReader();
  const read = assert.rejects(reader.read(), /Protected stream interrupted/);
  t.mock.timers.tick(15_000);
  await read;
  t.mock.timers.tick(30_000);
  assert.equal(calls, 1);
  assert.ok(cancelled);
});

test("OIDC client binds callback, signed identities, liveness and logout to the initiating session", async (t) => {
  const issuer = "https://accounts.example.test/api/auth";
  const origin = "https://billy.example.test";
  const gateway = "https://gateway.example.test";
  const config = {
    issuer, origin, gateway, resource: gateway, userInfo: issuer + "/oauth2/userinfo",
    discovery: issuer + "/.well-known/openid-configuration", jwks: issuer + "/jwks",
    clientId: "synthetic-client", secret: "synthetic-client-secret",
    callback: origin + "/api/auth/callback", logoutReturn: origin + "/api/auth/signed-out",
    transactionSeconds: 300, sessionSeconds: 300, secure: true,
  };
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "fixture", use: "sig", alg: "RS256" };
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    iss: issuer, aud: [gateway, config.userInfo], sub: "15b70ea6-042b-445b-9298-59338bc7fe03",
    tenant_id: "a5138820-4965-4519-a4f4-b7e050dc54f0", sid: "synthetic-session",
    azp: config.clientId, client_id: config.clientId, product_id: "billy", permissions: ["ai:use"],
    iat: now, exp: now + 300,
  };
  const sign = (payload, typ) => new SignJWT(payload)
    .setProtectedHeader({ alg: "RS256", kid: "fixture", typ }).sign(privateKey);
  const access = await sign(claims, "at+jwt");
  let nonce, challenge, differentSubject = false, introspection = { ...claims, active: true, token_type: "Bearer" };
  const flows = new Map();
  let session;
  let rotations = 0;
  const store = {
    async putFlow(kind, state, browser, data) { flows.set(state, { kind, browser, data }); },
    async takeFlow(kind, state, browser) {
      const flow = flows.get(state);
      if (flow?.browser !== browser || flow?.kind !== kind) return null;
      flows.delete(state);
      return flow.data;
    },
    async create(value, previous) {
      assert.equal(previous, "previous");
      session = value;
      return "rotated-" + ++rotations;
    },
    async read() { return session; },
  };
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const endpoint = String(url);
    const headers = new Headers(init?.headers);
    if (endpoint === config.discovery) return Response.json({
      issuer, jwks_uri: config.jwks, authorization_endpoint: issuer + "/oauth2/authorize",
      token_endpoint: issuer + "/oauth2/token", introspection_endpoint: issuer + "/oauth2/introspect",
      end_session_endpoint: issuer + "/oauth2/end-session", code_challenge_methods_supported: ["S256"],
    });
    if (endpoint === config.jwks) return Response.json({ keys: [jwk] });
    if (endpoint === issuer + "/oauth2/token") {
      const body = new URLSearchParams(init.body);
      assert.match(headers.get("authorization"), /^Basic /);
      assert.equal(body.get("redirect_uri"), config.callback);
      assert.equal(body.get("resource"), gateway);
      const { createHash } = await import("node:crypto");
      assert.equal(createHash("sha256").update(body.get("code_verifier")).digest("base64url"), challenge);
      const id = await sign({
        iss: issuer, aud: config.clientId, sub: differentSubject ? "other" : claims.sub,
        sid: claims.sid, iat: now, exp: now + 300, nonce,
      }, "JWT");
      return Response.json({ access_token: access, id_token: id, token_type: "Bearer" });
    }
    if (endpoint === issuer + "/oauth2/introspect") {
      assert.match(headers.get("authorization"), /^Basic /);
      assert.equal(new URLSearchParams(init.body).get("token"), access);
      if (!introspection) throw Error("temporary failure");
      return Response.json(introspection);
    }
    if (endpoint === gateway + "/api/v1/context") {
      assert.equal(headers.get("authorization"), "Bearer " + access);
      return Response.json({ data: { userId: claims.sub, tenantId: claims.tenant_id,
        permissions: claims.permissions, scopes: [], roles: [] } });
    }
    throw Error("Unexpected destination");
  });
  const auth = new IdentityAuth(config, store);
  const registration = await auth.start(undefined, true);
  assert.equal(registration.url.searchParams.get("prompt"), "create");
  assert.equal(registration.url.searchParams.get("redirect_uri"), config.callback);
  assert.equal(registration.url.searchParams.get("code_challenge_method"), "S256");
  async function start() {
    const flow = await auth.start();
    nonce = flow.url.searchParams.get("nonce");
    challenge = flow.url.searchParams.get("code_challenge");
    assert.equal(flow.url.searchParams.get("code_challenge_method"), "S256");
    assert.equal(flow.url.searchParams.get("scope"), "openid profile");
    assert.equal(flow.url.searchParams.has("prompt"), false);
    return { ...flow, response: new URLSearchParams({ code: "synthetic-code", state: flow.url.searchParams.get("state") }) };
  }
  const flow = await start();
  await assert.rejects(auth.complete(flow.response, opaqueId()), { code: "AUTH_REQUIRED" });
  assert.equal((await auth.complete(flow.response, flow.browser, "previous")).sessionId, "rotated-1");
  await assert.rejects(auth.complete(flow.response, flow.browser), { code: "AUTH_REQUIRED" });
  assert.equal((await auth.require("rotated-1")).tenantId, claims.tenant_id);
  introspection.tenant_id = "other-tenant";
  await assert.rejects(auth.require("rotated-1"), { code: "FORBIDDEN" });
  introspection = { active: false };
  await assert.rejects(auth.require("rotated-1"), { code: "AUTH_REQUIRED" });
  introspection = null;
  await assert.rejects(auth.require("rotated-1"), { code: "AUTH_UNAVAILABLE" });
  const logout = await auth.centralLogout(session, flow.browser);
  assert.equal(logout.url.searchParams.get("post_logout_redirect_uri"), config.logoutReturn);
  const logoutState = logout.url.searchParams.get("state");
  introspection = { active: false };
  assert.equal(await auth.confirmLogout(logoutState, opaqueId()), false);
  assert.equal(await auth.confirmLogout(logoutState, flow.browser), true);
  assert.equal(await auth.confirmLogout(logoutState, flow.browser), false);
  const stillActive = await auth.centralLogout(session, flow.browser);
  introspection = { ...claims, active: true, token_type: "Bearer" };
  assert.equal(await auth.confirmLogout(stillActive.url.searchParams.get("state"), flow.browser), false);
  differentSubject = true;
  const mismatch = await start();
  await assert.rejects(auth.complete(mismatch.response, mismatch.browser, "previous"), { code: "AUTH_REQUIRED" });
  assert.equal(rotations, 1);
});

test("Identity Gateway clients send each session bearer and never read development tokens", async () => {
  const env = { NODE_ENV: "production", BILLY_AUTH_PROFILE: "identity" };
  const seen = [];
  let reads = 0;
  const deps = {
    env, gatewayUrl: "https://gateway.example.test",
    readTokenFile: async () => { reads++; return "dev.fixture.token"; },
    fetchFn: async (_url, init) => {
      seen.push(new Headers(init.headers).get("authorization"));
      assert.equal(init.redirect, "error");
      return new Response(null, { status: 401 });
    },
  };
  for (const [call, accessToken] of [[listConversations, "account.a.token"], [fetchModelCatalog, "account.b.token"]]) {
    await assert.rejects(call({ ...deps, accessToken }), {
      code: "TOKEN_REJECTED", message: "Gateway rejected the account credential",
    });
    await assert.rejects(call(deps), { code: "TOKEN_UNAVAILABLE" });
  }
  assert.equal(reads, 0);
  assert.deepEqual(seen, ["Bearer account.a.token", "Bearer account.b.token"]);
});
