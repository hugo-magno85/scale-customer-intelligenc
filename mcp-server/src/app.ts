import { randomBytes } from "node:crypto";
import type { Env } from "./config/env.js";
import { createVerifier, type TokenVerifier } from "./auth/tokens.js";
import { createAdapter } from "./integrations/index.js";
import type { SystemAdapter } from "./integrations/adapter.js";
import type { ToolDeps } from "./tools/registry.js";
import { createAuditSink, type AuditSink } from "./utils/audit.js";
import { Confirmations } from "./utils/confirm.js";
import type { CallContext } from "./integrations/adapter.js";
import { OAuthServer } from "./oauth/server.js";
import { SciAccountClient } from "./oauth/sci-login.js";
import { OAuthStore } from "./oauth/store.js";
import { AppError } from "./utils/errors.js";
import { logger } from "./utils/logger.js";

export interface AppContext {
  env: Env;
  deps: ToolDeps;
  verifier: TokenVerifier;
  /** Presente com MCP_LOGIN_PROVIDER=scale-ci (login com a conta do Scale). */
  oauth?: OAuthServer;
  store?: OAuthStore;
}

/** Monta as dependências a partir do ambiente. Testes podem injetar adapter, audit e fetch. */
export function buildApp(
  env: Env,
  overrides: {
    adapter?: SystemAdapter;
    audit?: AuditSink;
    fetchImpl?: typeof fetch;
    verifier?: TokenVerifier;
    dataDir?: string;
  } = {},
): AppContext {
  // Códigos de confirmação são assinados com o segredo do servidor. No modo oauth (sem segredo próprio)
  // usa-se um segredo aleatório por processo: códigos não valem após reinício nem entre réplicas.
  const confirmSecret = env.MCP_AUTH_SECRET ?? randomBytes(48).toString("base64");

  // Login com a conta do Scale: cada empresa usa a própria chave de serviço (guardada cifrada).
  let store: OAuthStore | undefined;
  let oauth: OAuthServer | undefined;
  let credentials = {};
  if (env.MCP_LOGIN_PROVIDER === "scale-ci") {
    store = new OAuthStore(overrides.dataDir ?? env.MCP_DATA_DIR, env.MCP_AUTH_SECRET!);
    const s = store;
    oauth = new OAuthServer(
      env,
      s,
      new SciAccountClient(env.SYSTEM_API_URL!, env.SYSTEM_API_TIMEOUT_MS, overrides.fetchImpl),
    );
    credentials = {
      apiKey: async (c: CallContext) => {
        const k = s.getTenantKey(c.identity.tenantId);
        if (!k)
          throw new AppError(
            "NOT_CONFIGURED",
            "O conector do Claude foi desativado para esta empresa. Peça a um administrador para conectar de novo.",
          );
        return k.key;
      },
      onUnauthorized: (c: CallContext) => {
        // Chave revogada/expirada no Scale: descarta e desconecta todos da empresa.
        logger.warn("chave do conector recusada pelo Scale; desconectando a empresa", {
          tenantId: c.identity.tenantId,
        });
        s.deleteTenantKey(c.identity.tenantId);
        s.revokeAllForTenant(c.identity.tenantId);
      },
    };
  }
  return {
    env,
    oauth,
    store,
    verifier: overrides.verifier ?? createVerifier(env),
    deps: {
      adapter: overrides.adapter ?? createAdapter(env, overrides.fetchImpl, credentials),
      audit: overrides.audit ?? createAuditSink(env.MCP_AUDIT_LOG_FILE),
      confirmations: new Confirmations(confirmSecret),
      readOnly: env.MCP_READ_ONLY,
      confirmAllWrites: env.MCP_CONFIRM_ALL_WRITES,
    },
  };
}
