import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerPrompts } from "./prompts/index.js";
import { registerResources } from "./resources/index.js";
import { ALL_TOOLS } from "./tools/index.js";
import { registerTools, type ToolDefinition, type ToolDeps } from "./tools/registry.js";
import type { Identity } from "./types/identity.js";

export const SERVER_INFO = { name: "scale-mcp-server", version: "0.1.0" } as const;

const INSTRUCTIONS =
  "Servidor MCP do sistema da empresa. Todas as consultas e operações valem apenas para a empresa do usuário " +
  "conectado. Valores monetários nas respostas estão em centavos (campos *Cents); nas entradas, em reais. " +
  "Nunca invente dados: se uma ferramenta retornar erro NOT_CONFIGURED, informe ao usuário que a integração ainda " +
  "não oferece aquela operação. Operações críticas devolvem um pedido de confirmação: mostre o resumo ao usuário e " +
  "só repita a chamada com o código se ele concordar.";

/**
 * Cria uma instância do servidor MCP para UMA identidade (uma sessão).
 * Cada sessão HTTP tem sua própria instância: nada é compartilhado entre usuários/empresas.
 */
export function createMcpServer(
  identity: Identity,
  deps: ToolDeps,
  opts: { tools?: ToolDefinition[]; sessionId?: () => string | undefined } = {},
) {
  const tools = opts.tools ?? ALL_TOOLS;
  const server = new McpServer(SERVER_INFO, {
    capabilities: { tools: {}, resources: {}, prompts: {}, logging: {} },
    instructions: INSTRUCTIONS,
  });
  registerTools(server, tools, identity, deps, opts.sessionId ?? (() => undefined));
  registerResources(server, identity, tools, deps.adapter.name);
  registerPrompts(server);
  return server;
}
