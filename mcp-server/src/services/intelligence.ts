import type { CallContext, SystemAdapter } from "../integrations/adapter.js";
import type { ChurnSignal, Deal, HealthScore } from "../types/domain.js";
import { daysBetween, today } from "../utils/format.js";

/**
 * Análises calculadas sobre dados reais do sistema (sem estimativas de IA).
 * Toda saída informa a base usada (quantidade de registros) e as limitações.
 */
export interface CommercialPerformance {
  period: { from: string; to: string };
  base: { deals: number; truncated: boolean };
  pipeline: {
    openDeals: number;
    openAmountCents: number;
    byStage: { stage: string; deals: number; amountCents: number }[];
  };
  closed: {
    won: number;
    lost: number;
    wonAmountCents: number;
    winRate: number | null;
    averageTicketCents: number | null;
    averageCycleDays: number | null;
  };
  attention: {
    overdueClose: { id: string; title: string; customer: string | null; expectedCloseDate: string }[];
    stale: { id: string; title: string; customer: string | null; daysInStage: number }[];
    openInHighRiskCustomers: number;
  };
  notes: string[];
}

export interface ChurnAnalysis {
  base: { customersWithScore: number; openSignals: number };
  distribution: { healthy: number; attention: number; highRisk: number; noData: number };
  revenueAtRiskCents: number;
  signalsBySeverity: Record<ChurnSignal["severity"], number>;
  topFactors: { factor: string; customers: number }[];
  customersAtRisk: {
    customerId: string;
    customer: string | null;
    score: number | null;
    trend: number | null;
    openSignals: number;
    revenueAtRiskCents: number;
    mainFactor: string | null;
  }[];
  notes: string[];
}

const STALE_DAYS = 30;
const DEAL_SCAN_LIMIT = 500;

export class IntelligenceService {
  constructor(private readonly a: SystemAdapter) {}

  async commercialPerformance(c: CallContext, q: { from?: string; to?: string; pipelineId?: string }) {
    const to = q.to ?? today();
    const from = q.from ?? new Date(new Date(to).getTime() - 90 * 86_400_000).toISOString().slice(0, 10);
    const page = await this.a.searchDeals(c, { pipelineId: q.pipelineId, limit: DEAL_SCAN_LIMIT });
    return analyzeDeals(page.items, from, to, page.total != null && page.total > page.items.length);
  }

  async churn(c: CallContext, customerId?: string): Promise<ChurnAnalysis> {
    const [health, signals] = await Promise.all([
      this.a.getHealthScores(c, { customerId, limit: 1000 }),
      this.a.getChurnSignals(c, { customerId }),
    ]);
    return analyzeChurn(health, signals);
  }
}

export function analyzeDeals(
  deals: Deal[],
  from: string,
  to: string,
  truncated: boolean,
): CommercialPerformance {
  const inPeriod = (d: string | null) => !!d && d.slice(0, 10) >= from && d.slice(0, 10) <= to;
  const open = deals.filter((d) => d.status === "open");
  const won = deals.filter((d) => d.status === "won" && inPeriod(d.closedAt));
  const lost = deals.filter((d) => d.status === "lost" && inPeriod(d.closedAt));
  const sum = (ds: Deal[]) => ds.reduce((s, d) => s + (d.amountCents ?? 0), 0);
  const byStage = new Map<string, { deals: number; amountCents: number }>();
  for (const d of open) {
    const k = d.stageName ?? "Sem etapa";
    const cur = byStage.get(k) ?? { deals: 0, amountCents: 0 };
    byStage.set(k, { deals: cur.deals + 1, amountCents: cur.amountCents + (d.amountCents ?? 0) });
  }
  const cycles = won
    .filter((d) => d.createdAt && d.closedAt)
    .map((d) => daysBetween(d.createdAt!, d.closedAt!));
  const wonWithAmount = won.filter((d) => d.amountCents != null);
  const now = today();
  const notes: string[] = [];
  if (truncated)
    notes.push(`Análise limitada aos ${deals.length} negócios mais recentes retornados pela API.`);
  if (won.length + lost.length < 5)
    notes.push(
      "Poucos negócios fechados no período: taxa de conversão e ciclo médio têm baixa confiabilidade.",
    );
  if (open.some((d) => d.amountCents == null))
    notes.push("Há negócios sem valor; os totais em R$ consideram só os que têm valor.");
  return {
    period: { from, to },
    base: { deals: deals.length, truncated },
    pipeline: {
      openDeals: open.length,
      openAmountCents: sum(open),
      byStage: [...byStage].map(([stage, v]) => ({ stage, ...v })),
    },
    closed: {
      won: won.length,
      lost: lost.length,
      wonAmountCents: sum(won),
      winRate: won.length + lost.length ? won.length / (won.length + lost.length) : null,
      averageTicketCents: wonWithAmount.length ? Math.round(sum(wonWithAmount) / wonWithAmount.length) : null,
      averageCycleDays: cycles.length ? Math.round(cycles.reduce((s, x) => s + x, 0) / cycles.length) : null,
    },
    attention: {
      overdueClose: open
        .filter((d) => d.expectedCloseDate && d.expectedCloseDate < now)
        .slice(0, 20)
        .map((d) => ({
          id: d.id,
          title: d.title,
          customer: d.customerName,
          expectedCloseDate: d.expectedCloseDate!,
        })),
      stale: open
        .filter((d) => d.stageChangedAt && daysBetween(d.stageChangedAt, now) > STALE_DAYS)
        .slice(0, 20)
        .map((d) => ({
          id: d.id,
          title: d.title,
          customer: d.customerName,
          daysInStage: daysBetween(d.stageChangedAt!, now),
        })),
      openInHighRiskCustomers: open.filter((d) => d.customerHealth === "high_risk").length,
    },
    notes,
  };
}

export function analyzeChurn(health: HealthScore[], signals: ChurnSignal[]): ChurnAnalysis {
  const open = signals.filter((s) => s.status !== "resolved");
  const dist = { healthy: 0, attention: 0, highRisk: 0, noData: 0 };
  for (const h of health) {
    if (h.classification === "healthy") dist.healthy++;
    else if (h.classification === "attention") dist.attention++;
    else if (h.classification === "high_risk") dist.highRisk++;
    else dist.noData++;
  }
  const bySev: ChurnAnalysis["signalsBySeverity"] = { critical: 0, high: 0, medium: 0, low: 0 };
  const factorCustomers = new Map<string, Set<string>>();
  const perCustomer = new Map<
    string,
    { name: string | null; n: number; risk: number; factors: Map<string, number> }
  >();
  for (const s of open) {
    bySev[s.severity]++;
    if (!factorCustomers.has(s.factor)) factorCustomers.set(s.factor, new Set());
    factorCustomers.get(s.factor)!.add(s.customerId);
    const pc = perCustomer.get(s.customerId) ?? { name: s.customerName, n: 0, risk: 0, factors: new Map() };
    pc.n++;
    pc.risk += s.revenueAtRiskCents ?? 0;
    const w = { critical: 4, high: 3, medium: 2, low: 1 }[s.severity];
    pc.factors.set(s.factor, (pc.factors.get(s.factor) ?? 0) + w);
    perCustomer.set(s.customerId, pc);
  }
  const healthById = new Map(health.map((h) => [h.customerId, h]));
  const riskIds = new Set([
    ...perCustomer.keys(),
    ...health.filter((h) => h.classification === "high_risk").map((h) => h.customerId),
  ]);
  const customersAtRisk = [...riskIds]
    .map((id) => {
      const h = healthById.get(id);
      const pc = perCustomer.get(id);
      const main = pc ? ([...pc.factors].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null) : null;
      return {
        customerId: id,
        customer: h?.customerName ?? pc?.name ?? null,
        score: h?.score ?? null,
        trend: h?.trend ?? null,
        openSignals: pc?.n ?? 0,
        revenueAtRiskCents: pc?.risk ?? 0,
        mainFactor: main,
      };
    })
    .sort((a, b) => b.revenueAtRiskCents - a.revenueAtRiskCents || (a.score ?? 101) - (b.score ?? 101))
    .slice(0, 15);
  const notes: string[] = [];
  if (dist.noData)
    notes.push(`${dist.noData} cliente(s) sem health score: não entram na distribuição de saúde.`);
  if (open.some((s) => s.revenueAtRiskCents == null))
    notes.push("Alguns sinais não têm receita em risco informada; o total em R$ considera só os informados.");
  return {
    base: { customersWithScore: health.length - dist.noData, openSignals: open.length },
    distribution: dist,
    revenueAtRiskCents: open.reduce((s, x) => s + (x.revenueAtRiskCents ?? 0), 0),
    signalsBySeverity: bySev,
    topFactors: [...factorCustomers]
      .map(([factor, set]) => ({ factor, customers: set.size }))
      .sort((a, b) => b.customers - a.customers)
      .slice(0, 8),
    customersAtRisk,
    notes,
  };
}
