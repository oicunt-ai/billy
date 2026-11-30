import { Pool } from "pg";
import type { IdentityConfig } from "./identity-config.ts";
import { digest, isOpaque, opaqueId, seal, unseal } from "./session-crypto.ts";

export type Session = {
  userId: string; tenantId: string; sid: string; exp: number;
  access: string; idToken: string; displayName: string | null; expires: number;
};
type Flow = { nonce?: string; verifier?: string; logoutAccess?: string; logoutExp?: number };

export class SessionStore {
  private readonly pool: Pool;
  private readonly config: IdentityConfig;
  constructor(config: IdentityConfig) {
    this.config = config;
    this.pool = new Pool({
      connectionString: config.database, ssl: config.local ? false : { rejectUnauthorized: true },
      max: 5, connectionTimeoutMillis: 2500, statement_timeout: 2500, idleTimeoutMillis: 10000,
    });
    this.pool.on("error", () => {});
  }

  async ready() {
    // SELECT also checks runtime role access and expected migration columns.
    await this.pool.query("SELECT digest, sealed, expires_at FROM billy_auth.sessions LIMIT 0");
    await this.pool.query("SELECT digest, kind, browser, sealed, expires_at FROM billy_auth.flows LIMIT 0");
  }

  async putFlow(kind: "login" | "logout", state: string, browser: string, data: Flow) {
    // Bound opportunistic cleanup on each new authorization flow.
    for (const table of ["sessions", "flows"]) {
      await this.pool.query(`DELETE FROM billy_auth.${table} WHERE digest IN
        (SELECT digest FROM billy_auth.${table} WHERE expires_at <= now() ORDER BY expires_at
         LIMIT 50 FOR UPDATE SKIP LOCKED)`);
    }
    const id = digest(state);
    await this.pool.query(
      "INSERT INTO billy_auth.flows VALUES ($1,$2,$3,$4, now()+$5*interval '1 second')",
      [id, kind, digest(browser), seal(data, this.config.encryptionKey, kind + id), this.config.transactionSeconds],
    );
  }

  async takeFlow(kind: "login" | "logout", state?: string, browser?: string) {
    if (!isOpaque(state) || !isOpaque(browser)) return null;
    const id = digest(state);
    const result = await this.pool.query<{ sealed: string }>(
      "DELETE FROM billy_auth.flows WHERE digest=$1 AND browser=$2 AND kind=$3 AND expires_at>now() RETURNING sealed",
      [id, digest(browser), kind],
    );
    return result.rows[0] ? unseal<Flow>(result.rows[0].sealed, this.config.encryptionKey, kind + id) : null;
  }

  async create(session: Session, previous?: string) {
    const id = opaqueId();
    const hash = digest(id);
    // One statement revokes the preceding session and installs the new ID.
    await this.pool.query(
      `WITH revoked AS (DELETE FROM billy_auth.sessions WHERE digest=$1)
       INSERT INTO billy_auth.sessions VALUES ($2,$3,to_timestamp($4 / 1000.0))`,
      [isOpaque(previous) ? digest(previous) : null, hash,
        seal(session, this.config.encryptionKey, "session" + hash), session.expires],
    );
    return id;
  }

  async read(id?: string, revoke = false) {
    if (!isOpaque(id)) return null;
    const hash = digest(id);
    const result = await this.pool.query<{ sealed: string }>(revoke
      ? "DELETE FROM billy_auth.sessions WHERE digest=$1 RETURNING sealed"
      : "SELECT sealed FROM billy_auth.sessions WHERE digest=$1 AND expires_at>now()", [hash]);
    const row = result.rows[0];
    return row ? unseal<Session>(row.sealed, this.config.encryptionKey, "session" + hash) : null;
  }
}
