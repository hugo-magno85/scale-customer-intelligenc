import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { AppContext } from "../app.js";
import { createMcpServer } from "../server.js";
import { logger } from "../utils/logger.js";

/**
 * Modo local (Claude Desktop / Claude Code). O processo é iniciado pelo próprio cliente e atende um único
 * usuário: a identidade vem de MCP_LOCAL_TOKEN, validado como qualquer outro token (assinatura, validade,
 * revogação). stdout é exclusivo do protocolo; logs vão para stderr.
 */
export async function startStdio(app: AppContext) {
  const token = app.env.MCP_LOCAL_TOKEN;
  if (!token) throw new Error("MCP_LOCAL_TOKEN não definido (gere com: npm run token:create)");
  const identity = await app.verifier.verify(token, "stdio");
  const server = createMcpServer(identity, app.deps);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  logger.info("MCP iniciado (stdio)", {
    userId: identity.userId,
    tenantId: identity.tenantId,
    adapter: app.deps.adapter.name,
    scopes: [...identity.scopes],
  });
  return { close: () => server.close() };
}
