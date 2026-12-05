import { randomBytes } from "node:crypto";
import type { Env } from "./config/env.js";
import { createVerifier, type TokenVerifier } from "./auth/tokens.js";
import { createAdapter } from "./integrations/index.js";
import type { SystemAdapter } from "./integrations/adapter.js";
import type { ToolDeps } from "./tools/registry.js";
import { createAuditSink, type AuditSink } from "./utils/audit.js";
import { Confirmations } from "./utils/confirm.js";

export interface AppContext {
  env: Env;
  deps: ToolDeps;
  verifier: TokenVerifier;
}

/** Monta as dependências a partir do ambiente. Testes podem injetar adapter, audit e fetch. */
export function buildApp(
  env: Env,
  overrides: {
    adapter?: SystemAdapter;
    audit?: AuditSink;
    fetchImpl?: typeof fetch;
    verifier?: TokenVerifier;
  } = {},
): AppContext {
  // Códigos de confirmação são assinados com o segredo do servidor. No modo oauth (sem segredo próprio)
  // usa-se um segredo aleatório por processo: códigos não valem após reinício nem entre réplicas.
  const confirmSecret = env.MCP_AUTH_SECRET ?? randomBytes(48).toString("base64");
  return {
    env,
    verifier: overrides.verifier ?? createVerifier(env),
    deps: {
      adapter: overrides.adapter ?? createAdapter(env, overrides.fetchImpl),
      audit: overrides.audit ?? createAuditSink(env.MCP_AUDIT_LOG_FILE),
      confirmations: new Confirmations(confirmSecret),
      readOnly: env.MCP_READ_ONLY,
      confirmAllWrites: env.MCP_CONFIRM_ALL_WRITES,
    },
  };
}
