import type { CallContext, SystemAdapter } from "../integrations/adapter.js";
import type { Indicators } from "../types/domain.js";
import { brl, pct } from "../utils/format.js";
import { IntelligenceService, type ChurnAnalysis, type CommercialPerformance } from "./intelligence.js";

export type ReportType = "executivo" | "comercial" | "churn";

/** Relatório em Markdown montado só com dados retornados pelo sistema, com data e fontes. */
export class ReportService {
  private readonly intel: IntelligenceService;
  constructor(private readonly a: SystemAdapter) {
    this.intel = new IntelligenceService(a);
  }

  async generate(c: CallContext, q: { tipo: ReportType; from?: string; to?: string }) {
    const sections: string[] = [];
    const sources: string[] = [];
    const data: Record<string, unknown> = {};
    const generatedAt = new Date().toISOString();
    if (q.tipo === "executivo") {
      const ind = await this.a.getIndicators(c, { from: q.from, to: q.to });
      data.indicadores = ind;
      sections.push(indicatorsMd(ind));
      sources.push("indicadores do sistema");
    }
    if (q.tipo === "executivo" || q.tipo === "churn") {
      const ch = await this.intel.churn(c);
      data.churn = ch;
      sections.push(churnMd(ch));
      sources.push("health score e sinais de churn");
    }
    if (q.tipo === "executivo" || q.tipo === "comercial") {
      const perf = await this.intel.commercialPerformance(c, { from: q.from, to: q.to });
      data.comercial = perf;
      sections.push(perfMd(perf));
      sources.push("negócios dos funis");
    }
    const title = {
      executivo: "Relatório executivo",
      comercial: "Relatório comercial",
      churn: "Relatório de churn",
    }[q.tipo];
    const md = [
      `# ${title}`,
      `_Gerado em ${new Date(generatedAt).toLocaleString("pt-BR")} a partir de dados do sistema (${sources.join(", ")})._`,
      ...sections,
    ].join("\n\n");
    return { markdown: md, data, generatedAt };
  }
}

function fmt(v: number | null, unit: Indicators["items"][number]["unit"]) {
  if (v == null) return "—";
  if (unit === "cents") return brl(v);
  if (unit === "ratio") return pct(v);
  if (unit === "score_0_100") return `${(v / 10).toFixed(1).replace(".", ",")}/10`;
  return v.toLocaleString("pt-BR");
}

export function indicatorsMd(ind: Indicators) {
  const rows = ind.items.map((i) => `| ${i.label} | ${fmt(i.value, i.unit)} | ${fmt(i.previous, i.unit)} |`);
  return [
    `## Indicadores${ind.periodFrom ? ` (${ind.periodFrom} a ${ind.periodTo})` : ""}`,
    "| Indicador | Atual | Período anterior |",
    "|---|---|---|",
    ...rows,
  ].join("\n");
}

export function churnMd(ch: ChurnAnalysis) {
  const d = ch.distribution;
  const top = ch.customersAtRisk
    .slice(0, 10)
    .map(
      (x) =>
        `| ${x.customer ?? x.customerId} | ${x.score == null ? "—" : (x.score / 10).toFixed(1).replace(".", ",")} | ${x.openSignals} | ${brl(x.revenueAtRiskCents)} | ${x.mainFactor ?? "—"} |`,
    );
  return [
    "## Churn e saúde da carteira",
    `- Saudáveis: ${d.healthy} · Atenção: ${d.attention} · Alto risco: ${d.highRisk} · Sem dados: ${d.noData}`,
    `- Sinais de churn abertos: ${ch.base.openSignals} (críticos ${ch.signalsBySeverity.critical}, altos ${ch.signalsBySeverity.high})`,
    `- Receita em risco informada: ${brl(ch.revenueAtRiskCents)}`,
    ch.topFactors.length
      ? `- Principais fatores: ${ch.topFactors.map((f) => `${f.factor} (${f.customers})`).join("; ")}`
      : "",
    top.length
      ? [
          "",
          "| Cliente | Nota | Sinais | Receita em risco | Fator principal |",
          "|---|---|---|---|---|",
          ...top,
        ].join("\n")
      : "",
    ...ch.notes.map((n) => `> ${n}`),
  ]
    .filter(Boolean)
    .join("\n");
}

export function perfMd(p: CommercialPerformance) {
  const c = p.closed;
  return [
    `## Performance comercial (${p.period.from} a ${p.period.to})`,
    `- Em aberto: ${p.pipeline.openDeals} negócios, ${brl(p.pipeline.openAmountCents)}`,
    `- Fechados no período: ${c.won} ganhos (${brl(c.wonAmountCents)}) e ${c.lost} perdidos · conversão ${pct(c.winRate)}`,
    `- Ticket médio ganho: ${brl(c.averageTicketCents)} · ciclo médio: ${c.averageCycleDays ?? "—"} dias`,
    p.pipeline.byStage.length
      ? [
          "",
          "| Etapa | Negócios | Valor |",
          "|---|---|---|",
          ...p.pipeline.byStage.map((s) => `| ${s.stage} | ${s.deals} | ${brl(s.amountCents)} |`),
        ].join("\n")
      : "",
    p.attention.overdueClose.length
      ? `- Previsão de fechamento vencida: ${p.attention.overdueClose.length} negócio(s)`
      : "",
    p.attention.stale.length
      ? `- Parados há mais de 30 dias na etapa: ${p.attention.stale.length} negócio(s)`
      : "",
    p.attention.openInHighRiskCustomers
      ? `- Negócios abertos em clientes de alto risco: ${p.attention.openInHighRiskCustomers}`
      : "",
    ...p.notes.map((n) => `> ${n}`),
  ]
    .filter(Boolean)
    .join("\n");
}
