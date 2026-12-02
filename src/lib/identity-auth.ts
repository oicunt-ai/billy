import * as oidc from "openid-client";
import { identityConfig, type IdentityConfig } from "./identity-config.ts";
import { IdentityAccessTokenVerifier } from "./identity-token.ts";
import { SessionStore, type Session } from "./session-store.ts";
import { isOpaque, opaqueId } from "./session-crypto.ts";

export class SessionFailure extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const required = () => new SessionFailure(401, "AUTH_REQUIRED", "Sign in to OICUNT Accounts");
const unavailable = () => new SessionFailure(503, "AUTH_UNAVAILABLE", "Account service unavailable");
const denied = () => new SessionFailure(403, "FORBIDDEN", "BILLY access denied");

function binding(value: Record<string, unknown>, identity: { userId: string; tenantId: string; sid: string }, clientId: string) {
  return value.sub === identity.userId && value.tenant_id === identity.tenantId &&
    value.sid === identity.sid && value.client_id === clientId && value.azp === clientId &&
    value.product_id === "billy" && Array.isArray(value.permissions) &&
    value.permissions.length === 1 && value.permissions[0] === "ai:use";
}

async function boundedFetch(input: Parameters<typeof fetch>[0], init?: RequestInit) {
  const deadline = AbortSignal.timeout(3000);
  const response = await fetch(input, { ...init, cache: "no-store", redirect: "error",
    signal: init?.signal ? AbortSignal.any([deadline, init.signal]) : deadline });
  if (!response.body) return response;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 65536) throw unavailable();
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return new Response(Buffer.concat(chunks), { status: response.status, headers: response.headers });
}

export class IdentityAuth {
  readonly config: IdentityConfig;
  readonly store: Pick<SessionStore, "ready" | "putFlow" | "takeFlow" | "create" | "read">;
  private readonly verifier: IdentityAccessTokenVerifier;
  private relyingParty?: Promise<oidc.Configuration>;

  constructor(config = identityConfig(), store = new SessionStore(config)) {
    this.config = config;
    this.store = store;
    this.verifier = new IdentityAccessTokenVerifier({
      issuer: config.issuer, jwksUri: config.jwks, resource: config.resource,
      userInfoAudience: config.userInfo, clientId: config.clientId, deniedKids: [],
    });
  }

  get sessionCookie() { return this.config.secure ? "__Host-billy_session" : "billy_session_test"; }
  get flowCookie() { return this.config.secure ? "__Host-billy_flow" : "billy_flow_test"; }

  private party() {
    if (!this.relyingParty) this.relyingParty = this.discover().catch(() => {
      this.relyingParty = undefined;
      throw unavailable();
    });
    return this.relyingParty;
  }

  private async discover() {
    const { issuer, discovery, jwks, clientId, secret, local } = this.config;
    const authorization = issuer + "/oauth2/authorize";
    const token = issuer + "/oauth2/token";
    const introspection = issuer + "/oauth2/introspect";
    const logout = issuer + "/oauth2/end-session";
    const allowed = new Set([discovery, jwks, token, introspection]);
    const rp = await oidc.discovery(new URL(discovery), clientId, {
      redirect_uris: [this.config.callback], id_token_signed_response_alg: "RS256",
    }, oidc.ClientSecretBasic(secret), {
      timeout: 3,
      execute: local ? [oidc.allowInsecureRequests, oidc.enableNonRepudiationChecks] : [oidc.enableNonRepudiationChecks],
      [oidc.customFetch]: (url, init) => {
        if (!allowed.has(String(url))) throw unavailable();
        return boundedFetch(url, { ...init, body: init.body instanceof Uint8Array ? new Uint8Array(init.body) : init.body });
      },
    });
    const metadata = rp.serverMetadata();
    if (metadata.issuer !== issuer || metadata.jwks_uri !== jwks ||
        metadata.authorization_endpoint !== authorization || metadata.token_endpoint !== token ||
        metadata.introspection_endpoint !== introspection || metadata.end_session_endpoint !== logout ||
        !metadata.code_challenge_methods_supported?.includes("S256")) throw unavailable();
    return rp;
  }

  async start(browser?: string, registration = false) {
    const rp = await this.party();
    const state = opaqueId();
    const nonce = oidc.randomNonce();
    const verifier = oidc.randomPKCECodeVerifier();
    browser = isOpaque(browser) ? browser : opaqueId();
    await this.store.putFlow("login", state, browser, { nonce, verifier });
    const url = oidc.buildAuthorizationUrl(rp, {
      ...(registration ? { prompt: "create" } : {}),
      redirect_uri: this.config.callback, scope: "openid profile", resource: this.config.resource,
      state, nonce, code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
      code_challenge_method: "S256",
    });
    return { browser, url };
  }

  async complete(search: URLSearchParams, browser?: string, previous?: string) {
    const state = search.get("state") ?? undefined;
    const flow = search.getAll("state").length === 1 ? await this.store.takeFlow("login", state, browser) : null;
    if (!flow?.nonce || !flow.verifier || !state) throw required();
    const rp = await this.party();
    const callback = new URL(this.config.callback);
    callback.search = search.toString();
    let tokens;
    try {
      tokens = await oidc.authorizationCodeGrant(rp, callback, {
        expectedState: state, expectedNonce: flow.nonce, pkceCodeVerifier: flow.verifier, idTokenExpected: true,
      }, { resource: this.config.resource });
    } catch (error) {
      if (error instanceof oidc.ResponseBodyError &&
          ["invalid_client", "server_error", "temporarily_unavailable"].includes(error.error)) throw unavailable();
      if (error instanceof oidc.ClientError && ["OAUTH_TIMEOUT", "OAUTH_REQUEST_ERROR"].includes(error.code ?? "")) throw unavailable();
      throw required();
    }
    const id = tokens.claims();
    if (tokens.refresh_token || !tokens.id_token || !id) throw required();
    const token = await this.verifier.verifyToken(tokens.access_token).catch(() => { throw required(); });
    if (id.sub !== token.userId || id.sid !== token.sid) throw required();
    if (token.permissions[0] !== "ai:use") throw denied();
    const session: Session = {
      ...token, access: tokens.access_token, idToken: tokens.id_token,
      displayName: typeof id.name === "string" && id.name.length <= 128 ? id.name : null,
      expires: Math.min(token.exp * 1000, Date.now() + this.config.sessionSeconds * 1000),
    };
    if (session.expires <= Date.now()) throw required();
    await this.introspect(session);
    const response = await boundedFetch(this.config.gateway + "/api/v1/context", {
      headers: { Authorization: "Bearer " + session.access },
    });
    if (response.status === 401) throw new SessionFailure(502, "TOKEN_REJECTED", "Gateway rejected the account credential");
    if (response.status === 403) throw denied();
    if (!response.ok) throw unavailable();
    const { data } = await response.json();
    if (data?.userId !== token.userId || data?.tenantId !== token.tenantId ||
        data?.permissions?.length !== 1 || data.permissions[0] !== "ai:use" ||
        !Array.isArray(data.scopes) || data.scopes.length || !Array.isArray(data.roles) || data.roles.length) throw denied();
    const sessionId = await this.store.create(session, previous);
    return { session, sessionId };
  }

  private async introspect(session: Session) {
    let online;
    try {
      online = await oidc.tokenIntrospection(await this.party(), session.access, { token_type_hint: "access_token" });
    } catch {
      throw unavailable();
    }
    if (online.active !== true) throw required();
    if (!binding(online, session, this.config.clientId) || online.exp !== session.exp ||
        online.iss !== this.config.issuer || online.token_type !== "Bearer" ||
        !Array.isArray(online.aud) || online.aud.length !== 2 ||
        !online.aud.includes(this.config.resource) || !online.aud.includes(this.config.userInfo)) throw denied();
  }

  async require(sessionId?: string) {
    const session = await this.store.read(sessionId).catch(() => { throw unavailable(); });
    if (!session || session.expires <= Date.now()) throw required();
    const token = await this.verifier.verifyToken(session.access).catch(() => { throw unavailable(); });
    if (token.userId !== session.userId || token.tenantId !== session.tenantId ||
        token.sid !== session.sid || token.exp !== session.exp) throw required();
    if (token.permissions[0] !== "ai:use") throw denied();
    await this.introspect(session);
    if (session.expires <= Date.now()) throw required();
    return session;
  }

  async centralLogout(session: Session, browser?: string) {
    const rp = await this.party();
    const state = opaqueId();
    browser = isOpaque(browser) ? browser : opaqueId();
    await this.store.putFlow("logout", state, browser, {
      logoutAccess: session.access, logoutExp: session.exp,
    });
    const url = oidc.buildEndSessionUrl(rp, {
      id_token_hint: session.idToken, post_logout_redirect_uri: this.config.logoutReturn, state,
    });
    return { browser, url };
  }

  async confirmLogout(state: string, browser?: string) {
    const flow = await this.store.takeFlow("logout", state, browser);
    if (!flow?.logoutAccess || !flow.logoutExp || flow.logoutExp * 1000 <= Date.now()) return false;
    const result = await oidc.tokenIntrospection(await this.party(), flow.logoutAccess, {
      token_type_hint: "access_token",
    });
    // The provider may confirm logout of the browser's current Accounts
    // session if it differs from the session named in the ID-token hint.
    return result.active === false && flow.logoutExp * 1000 > Date.now();
  }
}

let instance: IdentityAuth | undefined;
export function identityAuth() { return instance ??= new IdentityAuth(); }
