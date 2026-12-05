import { z } from "zod";
import { DateOnly, Id, Limit } from "../schemas/common.js";
import { IntelligenceService } from "../services/intelligence.js";
import { ReportService } from "../services/reports.js";
import { AppError } from "../utils/errors.js";
import { brl, pct } from "../utils/format.js";
import { defineTool } from "./registry.js";

export const analisarPerformanceComercial = defineTool({
  name: "analisar_performance_comercial",
  title: "Analisar performance comercial",
  description:
    "Calcula, com os negócios reais dos funis, o pipeline em aberto por etapa, ganhos e perdidos no período, taxa de " +
    "conversão, ticket médio, ciclo médio, negócios com previsão vencida e parados há mais de 30 dias. " +
    "Padrão: últimos 90 dias. Informa limitações da base (poucos fechamentos, valores ausentes).",
  scope: "inteligencia:ler",
  kind: "read",
  input: { de: DateOnly.optional(), ate: DateOnly.optional(), funil_id: Id.optional() },
  async run(a, c, d) {
    const r = await new IntelligenceService(d.adapter).commercialPerformance(c, {
      from: a.de,
      to: a.ate,
      pipelineId: a.funil_id,
    });
    return {
      summary:
        `Pipeline aberto: ${r.pipeline.openDeals} negócios (${brl(r.pipeline.openAmountCents)}). ` +
        `No período: ${r.closed.won} ganhos e ${r.closed.lost} perdidos, conversão ${pct(r.closed.winRate)}.`,
      data: { analise: r },
    };
  },
});

export const analisarChurn = defineTool({
  name: "analisar_churn",
  title: "Analisar churn",
  description:
    "Consolida o risco de churn da carteira (ou de um cliente): distribuição de saúde, sinais de churn abertos por " +
    "gravidade, receita em risco informada, fatores mais frequentes e clientes mais expostos.",
  scope: "inteligencia:ler",
  kind: "read",
  input: { cliente_id: Id.optional() },
  async run(a, c, d) {
    const r = await new IntelligenceService(d.adapter).churn(c, a.cliente_id);
    return {
      summary:
        `${r.base.openSignals} sinal(is) de churn aberto(s); ${r.distribution.highRisk} cliente(s) em alto risco; ` +
        `receita em risco informada ${brl(r.revenueAtRiskCents)}.`,
      data: { analise: r },
    };
  },
});

export const consultarHealthScore = defineTool({
  name: "consultar_health_score",
  title: "Consultar health score",
  description:
    "Health score (0–100) e classificação (healthy, attention, high_risk) de um cliente — com os fatores — ou da " +
    "carteira inteira quando cliente_id não é informado. A nota vem das análises das reuniões.",
  scope: "inteligencia:ler",
  kind: "read",
  input: { cliente_id: Id.optional(), limite: Limit(50, 1000) },
  async run(a, c, d) {
    const r = await d.adapter.getHealthScores(c, { customerId: a.cliente_id, limit: a.limite });
    const scored = r.filter((x) => x.score != null);
    return {
      summary: a.cliente_id
        ? r[0]?.score != null
          ? `Health score ${Math.round(r[0].score)}/100 (${r[0].classification ?? "sem classificação"}).`
          : "Cliente ainda sem health score (nenhuma reunião analisada)."
        : `${r.length} cliente(s); ${scored.length} com health score.`,
      data: { health: r },
    };
  },
});

export const gerarRelatorio = defineTool({
  name: "gerar_relatorio",
  title: "Gerar relatório",
  description:
    "Gera um relatório em Markdown com dados reais do sistema: executivo (indicadores + churn + comercial), " +
    "comercial ou churn. Retorna também os dados estruturados usados.",
  scope: "indicadores:ler",
  kind: "read",
  input: {
    tipo: z.enum(["executivo", "comercial", "churn"]).default("executivo"),
    de: DateOnly.optional(),
    ate: DateOnly.optional(),
  },
  async run(a, c, d) {
    if (!c.identity.scopes.has("inteligencia:ler") && a.tipo !== "executivo")
      throw new AppError("FORBIDDEN", "Relatórios comercial e de churn exigem a permissão inteligencia:ler.");
    const r = await new ReportService(d.adapter).generate(c, { tipo: a.tipo, from: a.de, to: a.ate });
    return { summary: r.markdown, data: { geradoEm: r.generatedAt, dados: r.data } };
  },
});
