import { authProfile } from "./auth-profile.ts";

export function identityConfig(env = process.env) {
  if (authProfile(env) !== "identity") throw new Error("Identity profile required");
  const local = env.BILLY_IDENTITY_LOOPBACK_HTTP === "true" &&
    (env.NODE_ENV === "development" || env.NODE_ENV === "test") &&
    !env.BILLY_DEPLOYMENT_ENV && !env.VERCEL_ENV;
  function required(name: string) {
    const value = env[name];
    if (!value || value !== value.trim()) throw new Error("Missing or invalid " + name);
    return value;
  }
  function endpoint(name: string) {
    const raw = required(name);
    const url = URL.canParse(raw) ? new URL(raw) : null;
    if (!url || url.username || url.password || /[?#\\]/.test(raw) ||
        (raw !== url.href && raw !== url.origin) ||
        (url.protocol !== "https:" && !(local && url.protocol === "http:" &&
          ["127.0.0.1", "[::1]"].includes(url.hostname)))) throw new Error("Invalid " + name);
    return raw;
  }
  function seconds(name: string, fallback: number, max: number) {
    const value = Number(env[name] ?? fallback);
    if (!Number.isSafeInteger(value) || value < 1 || value > max) throw new Error("Invalid " + name);
    return value;
  }
  const origin = endpoint("BILLY_PUBLIC_ORIGIN");
  const issuer = endpoint("BILLY_IDENTITY_ISSUER");
  const discovery = endpoint("BILLY_IDENTITY_DISCOVERY");
  const jwks = endpoint("BILLY_IDENTITY_JWKS");
  const callback = endpoint("BILLY_IDENTITY_CALLBACK");
  const logoutReturn = endpoint("BILLY_IDENTITY_LOGOUT_RETURN");
  const gateway = endpoint("OICUNT_PLATFORM_GATEWAY_URL");
  const resource = endpoint("BILLY_IDENTITY_RESOURCE");
  const userInfo = endpoint("BILLY_IDENTITY_USERINFO");
  const clientId = required("BILLY_IDENTITY_CLIENT_ID");
  const secret = required("BILLY_IDENTITY_CLIENT_SECRET");
  const keyString = required("BILLY_SESSION_ENCRYPTION_KEY");
  const encryptionKey = Buffer.from(keyString, "base64url");
  const database = required("BILLY_SESSION_DATABASE_URL");
  const db = URL.canParse(database) ? new URL(database) : null;
  if (new URL(origin).origin !== origin || origin === new URL(issuer).origin ||
      issuer.endsWith("/") || discovery !== issuer + "/.well-known/openid-configuration" ||
      jwks !== issuer + "/jwks" || userInfo !== issuer + "/oauth2/userinfo" || resource === userInfo ||
      callback !== origin + "/api/auth/callback" || logoutReturn !== origin + "/api/auth/signed-out" ||
      !/^[A-Za-z0-9_-]{8,128}$/.test(clientId) || secret.length < 32 ||
      encryptionKey.length !== 32 || encryptionKey.toString("base64url") !== keyString ||
      !db || db.protocol !== "postgresql:" || !db.username || !db.password ||
      !/^\/billy_sessions(?:_[a-z0-9_]+)?$/.test(db.pathname) || db.search || db.hash ||
      (local && !["127.0.0.1", "[::1]"].includes(db.hostname))) {
    throw new Error("Invalid BILLY Identity configuration");
  }
  return { origin, issuer, discovery, jwks, callback, logoutReturn, gateway, resource, userInfo,
    clientId, secret, encryptionKey, database, local, secure: origin.startsWith("https:"),
    sessionSeconds: seconds("BILLY_SESSION_SECONDS", 300, 300),
    transactionSeconds: seconds("BILLY_AUTH_TRANSACTION_SECONDS", 300, 600) };
}

export type IdentityConfig = ReturnType<typeof identityConfig>;
