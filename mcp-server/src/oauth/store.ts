import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

/**
 * Armazenamento persistente do login OAuth (arquivo SQLite em MCP_DATA_DIR):
 * - clientes registrados pelo Claude (DCR);
 * - refresh tokens (só o hash SHA-256);
 * - chave de serviço de cada empresa, cifrada com AES-256-GCM (chave derivada de MCP_AUTH_SECRET).
 * Códigos de autorização e etapas do login ficam só em memória (vida de poucos minutos).
 */
export interface OAuthClient {
  clientId: string;
  name: string;
  redirectUris: string[];
  createdAt: string;
}
export interface RefreshRecord {
  clientId: string;
  userId: string;
  tenantId: string;
  name: string | null;
  expiresAt: number;
}
export interface TenantKey {
  tenantId: string;
  key: string;
  keyId: string | null;
  createdBy: string;
}

export const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");

export class OAuthStore {
  private db: DatabaseSync;
  private aead: Buffer;

  constructor(path: string, secret: string) {
    if (path !== ":memory:") mkdirSync(path, { recursive: true });
    this.db = new DatabaseSync(path === ":memory:" ? ":memory:" : join(path, "mcp-oauth.db"));
    this.aead = Buffer.from(hkdfSync("sha256", secret, "scale-mcp", "tenant-service-keys", 32));
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS oauth_clients (
        client_id TEXT PRIMARY KEY, name TEXT NOT NULL, redirect_uris TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS refresh_tokens (
        token_hash TEXT PRIMARY KEY, client_id TEXT NOT NULL, user_id TEXT NOT NULL, tenant_id TEXT NOT NULL,
        name TEXT, expires_at INTEGER NOT NULL, created_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS refresh_tokens_user ON refresh_tokens (user_id, tenant_id);
      CREATE TABLE IF NOT EXISTS tenant_keys (
        tenant_id TEXT PRIMARY KEY, sealed_key TEXT NOT NULL, key_id TEXT, created_by TEXT NOT NULL,
        created_at TEXT NOT NULL);
    `);
  }

  close() {
    this.db.close();
  }

  // Clientes (DCR) ---------------------------------------------------------
  addClient(name: string, redirectUris: string[]): OAuthClient {
    const c = {
      clientId: `mcp_${randomBytes(16).toString("hex")}`,
      name,
      redirectUris,
      createdAt: new Date().toISOString(),
    };
    this.db
      .prepare("INSERT INTO oauth_clients (client_id, name, redirect_uris, created_at) VALUES (?, ?, ?, ?)")
      .run(c.clientId, c.name, JSON.stringify(c.redirectUris), c.createdAt);
    return c;
  }
  getClient(clientId: string): OAuthClient | null {
    const r = this.db.prepare("SELECT * FROM oauth_clients WHERE client_id = ?").get(clientId) as
      { client_id: string; name: string; redirect_uris: string; created_at: string } | undefined;
    return r
      ? {
          clientId: r.client_id,
          name: r.name,
          redirectUris: JSON.parse(r.redirect_uris) as string[],
          createdAt: r.created_at,
        }
      : null;
  }

  // Refresh tokens (rotativos) ---------------------------------------------
  addRefresh(r: RefreshRecord): string {
    const token = `rt_${randomBytes(32).toString("base64url")}`;
    this.db
      .prepare(
        "INSERT INTO refresh_tokens (token_hash, client_id, user_id, tenant_id, name, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .run(sha256(token), r.clientId, r.userId, r.tenantId, r.name, r.expiresAt, new Date().toISOString());
    return token;
  }
  /** Consome (apaga) o refresh token: uso único. */
  takeRefresh(token: string, now = Date.now()): RefreshRecord | null {
    const h = sha256(token);
    const r = this.db.prepare("SELECT * FROM refresh_tokens WHERE token_hash = ?").get(h) as
      | { client_id: string; user_id: string; tenant_id: string; name: string | null; expires_at: number }
      | undefined;
    if (!r) return null;
    this.db.prepare("DELETE FROM refresh_tokens WHERE token_hash = ?").run(h);
    if (r.expires_at < now) return null;
    return {
      clientId: r.client_id,
      userId: r.user_id,
      tenantId: r.tenant_id,
      name: r.name,
      expiresAt: r.expires_at,
    };
  }
  /** Devolve um refresh token consumido quando a renovação falhou por indisponibilidade temporária. */
  restoreRefresh(token: string, r: RefreshRecord) {
    this.db
      .prepare(
        "INSERT OR REPLACE INTO refresh_tokens (token_hash, client_id, user_id, tenant_id, name, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .run(sha256(token), r.clientId, r.userId, r.tenantId, r.name, r.expiresAt, new Date().toISOString());
  }
  revokeRefresh(token: string) {
    this.db.prepare("DELETE FROM refresh_tokens WHERE token_hash = ?").run(sha256(token));
  }
  revokeAllForTenant(tenantId: string) {
    this.db.prepare("DELETE FROM refresh_tokens WHERE tenant_id = ?").run(tenantId);
  }
  purgeExpired(now = Date.now()) {
    this.db.prepare("DELETE FROM refresh_tokens WHERE expires_at < ?").run(now);
  }

  // Chave de serviço por empresa (cifrada) ----------------------------------
  setTenantKey(k: TenantKey) {
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", this.aead, iv);
    c.setAAD(Buffer.from(k.tenantId));
    const sealed = Buffer.concat([iv, c.update(k.key, "utf8"), c.final(), c.getAuthTag()]).toString("base64");
    this.db
      .prepare(
        `INSERT INTO tenant_keys (tenant_id, sealed_key, key_id, created_by, created_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (tenant_id) DO UPDATE SET sealed_key = excluded.sealed_key, key_id = excluded.key_id,
           created_by = excluded.created_by, created_at = excluded.created_at`,
      )
      .run(k.tenantId, sealed, k.keyId, k.createdBy, new Date().toISOString());
  }
  getTenantKey(tenantId: string): TenantKey | null {
    const r = this.db.prepare("SELECT * FROM tenant_keys WHERE tenant_id = ?").get(tenantId) as
      { tenant_id: string; sealed_key: string; key_id: string | null; created_by: string } | undefined;
    if (!r) return null;
    const buf = Buffer.from(r.sealed_key, "base64");
    const d = createDecipheriv("aes-256-gcm", this.aead, buf.subarray(0, 12));
    d.setAAD(Buffer.from(tenantId));
    d.setAuthTag(buf.subarray(buf.length - 16));
    const key = Buffer.concat([d.update(buf.subarray(12, buf.length - 16)), d.final()]).toString("utf8");
    return { tenantId, key, keyId: r.key_id, createdBy: r.created_by };
  }
  deleteTenantKey(tenantId: string) {
    this.db.prepare("DELETE FROM tenant_keys WHERE tenant_id = ?").run(tenantId);
  }
}
