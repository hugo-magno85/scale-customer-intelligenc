import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { SCOPES } from "../auth/permissions.js";
import type { ToolDefinition } from "../tools/registry.js";
import type { Identity } from "../types/identity.js";

/** Recursos de contexto: quem é o usuário conectado e o que ele pode fazer. Não expõem dados de negócio. */
export function registerResources(
  server: McpServer,
  identity: Identity,
  tools: ToolDefinition[],
  systemName: string,
) {
  server.registerResource(
    "identidade",
    "sistema://identidade",
    {
      title: "Usuário e empresa conectados",
      description: "Usuário, empresa e permissões desta conexão MCP.",
      mimeType: "application/json",
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: "application/json",
          text: JSON.stringify(
            {
              usuario: identity.userId,
              nome: identity.name ?? null,
              empresa: identity.tenantId,
              sistema: systemName,
              permissoes: [...identity.scopes].map((s) => ({
                escopo: s,
                descricao: SCOPES[s as keyof typeof SCOPES],
              })),
              ferramentas: tools.filter((t) => identity.scopes.has(t.scope)).map((t) => t.name),
            },
            null,
            2,
          ),
        },
      ],
    }),
  );
}
