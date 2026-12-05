import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

/** Roteiros prontos que o usuário pode escolher no Claude. Só orientam o uso das ferramentas. */
export function registerPrompts(server: McpServer) {
  server.registerPrompt(
    "revisao_da_carteira",
    {
      title: "Revisão da carteira",
      description: "Analisa churn, saúde e performance comercial e propõe prioridades da semana.",
      argsSchema: { periodo_dias: z.string().optional().describe("Janela de análise em dias (padrão 30)") },
    },
    ({ periodo_dias }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text:
              `Faça uma revisão da carteira dos últimos ${periodo_dias ?? "30"} dias usando apenas dados das ferramentas: ` +
              "1) analisar_churn; 2) analisar_performance_comercial; 3) consultar_indicadores. " +
              "Liste os 5 clientes que exigem ação, com o motivo (dado real) e a próxima ação sugerida. " +
              "Não invente números; quando faltar dado, diga que falta. Não crie nem altere nada sem eu pedir.",
          },
        },
      ],
    }),
  );
  server.registerPrompt(
    "preparar_reuniao_cliente",
    {
      title: "Preparar reunião com cliente",
      description: "Monta um briefing do cliente: histórico, saúde, riscos, negócios e tarefas abertas.",
      argsSchema: { cliente: z.string().describe("Nome ou id do cliente") },
    },
    ({ cliente }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text:
              `Prepare um briefing para minha próxima reunião com o cliente "${cliente}". Use buscar_clientes para achar o id, ` +
              "depois consultar_historico, consultar_health_score, analisar_churn (do cliente), buscar_negocios e buscar_tarefas. " +
              "Entregue: contexto em 3 linhas, riscos com evidência, oportunidades, pendências e 5 perguntas para a reunião.",
          },
        },
      ],
    }),
  );
}
