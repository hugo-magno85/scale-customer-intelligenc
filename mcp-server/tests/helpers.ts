import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildApp, type AppContext } from "../src/app.js";
import { createVerifier, issueToken } from "../src/auth/tokens.js";
import { loadEnv, type Env } from "../src/config/env.js";
import { createMcpServer } from "../src/server.js";
import type { Identity } from "../src/types/identity.js";
import { memoryAuditSink } from "../src/utils/audit.js";
import { setLogLevel } from "../src/utils/logger.js";

setLogLevel("error");

/** Segredo exclusivo de teste (não é usado em nenhum ambiente real). */
export const TEST_SECRET = "segredo-de-teste-somente-para-vitest-0000000000";

export function testEnv(over: Record<string, string | undefined> = {}): Env {
  return loadEnv({
    NODE_ENV: "test",
    LOG_LEVEL: "error",
    MCP_AUTH_SECRET: TEST_SECRET,
    SYSTEM_API_KEY: "chave-de-teste",
    SYSTEM_API_TIMEOUT_MS: "800",
    SYSTEM_API_RETRIES: "2",
    ...over,
  });
}

export async function tokenFor(
  env: Env,
  o: { user?: string; tenant?: string; roles?: string[]; scopes?: string[]; expiresIn?: string } = {},
) {
  return issueToken(env, {
    userId: o.user ?? "u1",
    tenantId: o.tenant ?? "empresa-a",
    roles: o.roles ?? ["gestor"],
    scopes: o.scopes,
    expiresIn: o.expiresIn,
  });
}

export async function identityFor(env: Env, o: Parameters<typeof tokenFor>[1] = {}): Promise<Identity> {
  const { token } = await tokenFor(env, o);
  return createVerifier(env).verify(token, "stdio");
}

/** Conecta um cliente MCP real ao servidor por transporte em memória. */
export async function connect(env: Env, identity: Identity, app?: AppContext) {
  const audit = memoryAuditSink();
  const ctx = app ?? buildApp(env, { audit });
  const server = createMcpServer(identity, ctx.deps);
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await server.connect(st);
  const client = new Client({ name: "teste", version: "1.0.0" });
  await client.connect(ct);
  return {
    client,
    audit,
    app: ctx,
    async call(name: string, args: Record<string, unknown> = {}) {
      const r = await client.callTool({ name, arguments: args });
      return r as {
        isError?: boolean;
        structuredContent?: Record<string, any>;
        content: { type: string; text: string }[];
      };
    },
    async close() {
      await client.close();
      await server.close();
    },
  };
}
