import type {
  ChurnSignal,
  Contact,
  Customer,
  CustomerInput,
  Deal,
  DealInput,
  HealthClass,
  HealthScore,
  HistoryEvent,
  Indicators,
  Page,
  Pipeline,
  Task,
  TaskInput,
} from "../../types/domain.js";
import { AppError } from "../../utils/errors.js";
import type {
  CallContext,
  CustomerQuery,
  DealQuery,
  PeriodQuery,
  SystemAdapter,
  TaskQuery,
} from "../adapter.js";
import type { HttpClient } from "../http-client.js";

/**
 * Adaptador do Scale Customer Intelligence (API REST existente, sem alterá-la).
 * Usa somente endpoints que já existem; o que a API não oferece vira erro explicativo.
 * Isolamento: a API aplica RLS pelo cabeçalho x-tenant-id e pelas permissões do usuário do token
 * enviado em SYSTEM_API_KEY. Ver docs/CONTRATO-API.md (seção Scale Customer Intelligence).
 */

/* Formatos da API (apenas os campos usados). */
interface SciCustomer {
  id: string;
  name: string;
  segment: string | null;
  ownerName: string | null;
  mrrCents: number | null;
  status: string;
  createdAt: string;
  updatedAt: string;
}
interface SciContact {
  id: string;
  customerId: string;
  name: string;
  email: string | null;
  phone: string | null;
  jobTitle: string | null;
}
interface SciPipeline {
  id: string;
  name: string;
  source?: string | null;
  stages: { id: string; name: string; kind: "open" | "won" | "lost" }[];
}
interface SciDeal {
  id: string;
  pipelineId: string;
  stageId: string;
  customerId: string;
  customerName: string;
  customerHealth: HealthClass | null;
  title: string;
  ownerName: string | null;
  amountCents: number | null;
  expectedCloseDate: string | null;
  status: "open" | "won" | "lost";
  closedAt: string | null;
  stageChangedAt: string | null;
  createdAt: string;
}
interface SciTask {
  id: string;
  customerId: string | null;
  customerName: string | null;
  title: string;
  description: string | null;
  ownerName: string | null;
  dueDate: string | null;
  priority: string;
  status: string;
  createdAt: string;
  completedAt: string | null;
}
interface SciHealthSnapshot {
  id: string;
  meetingId: string | null;
  score: number | null;
  classification: HealthClass | null;
  factors: { indicator: string; score: number }[];
  createdAt: string;
}
interface SciHealthRow {
  customerId: string;
  customerName: string;
  score: number | null;
  classification: HealthClass | null;
  trend: number | null;
  lastMeetingAt: string | null;
  openRisks: number;
  mrrCents: number | null;
}
interface SciMeeting {
  id: string;
  title: string | null;
  meetingType: string;
  status: string;
  playbookName: string | null;
  ownerName: string | null;
  startedAt: string | null;
  endedAt: string | null;
  createdAt: string;
}
interface SciBiKpi {
  key: string;
  value: number | null;
  comparison: { previous: number | null };
  source: string;
}

const KPI: Record<string, { label: string; unit: Indicators["items"][number]["unit"] }> = {
  active_customers: { label: "Clientes ativos", unit: "count" },
  average_health: { label: "Customer Health médio (0–100)", unit: "score_0_100" },
  healthy: { label: "Clientes saudáveis", unit: "count" },
  attention: { label: "Clientes em atenção", unit: "count" },
  high_risk: { label: "Clientes em alto risco", unit: "count" },
  revenue_at_risk: { label: "Receita em risco", unit: "cents" },
  expansion: { label: "Potencial de expansão", unit: "cents" },
  analyzed_meetings: { label: "Reuniões analisadas", unit: "count" },
  pending_tasks: { label: "Tarefas pendentes", unit: "count" },
  overdue_tasks: { label: "Tarefas atrasadas", unit: "count" },
};

const id = (v: string) => encodeURIComponent(v);
const MAX_PIPELINES = 20;

export class ScaleCiAdapter implements SystemAdapter {
  readonly name = "scale-ci";
  constructor(private readonly http: HttpClient) {}

  private customer(x: SciCustomer): Customer {
    return {
      id: x.id,
      name: x.name,
      segment: x.segment,
      status: x.status,
      ownerName: x.ownerName,
      mrrCents: x.mrrCents,
      createdAt: x.createdAt,
      updatedAt: x.updatedAt,
    };
  }

  async searchCustomers(c: CallContext, q: CustomerQuery): Promise<Page<Customer>> {
    const r = await this.http.get<{ items: SciCustomer[]; total: number }>(c, "/customers", {
      q: q.q,
      limit: Math.min(q.limit, 100),
      offset: q.offset,
    });
    const items = r.items.map((x) => this.customer(x)).filter((x) => !q.status || x.status === q.status);
    // Com filtro de status aplicado aqui, o total da API deixa de ser exato
    return { items, total: q.status ? null : r.total };
  }
  async getCustomer(c: CallContext, cid: string) {
    return this.customer(await this.http.get<SciCustomer>(c, `/customers/${id(cid)}`));
  }
  async createCustomer(c: CallContext, i: CustomerInput) {
    if (i.status && i.status !== "active")
      throw new AppError(
        "VALIDATION",
        "No Customer Intelligence o cliente nasce ativo; altere o status depois.",
      );
    const r = await this.http.post<{ id: string }>(c, "/customers", {
      name: i.name,
      segment: i.segment,
      mrrCents: i.mrrCents,
      ownerUserId: i.ownerUserId,
    });
    return this.getCustomer(c, r.id);
  }
  async updateCustomer(c: CallContext, cid: string, i: CustomerInput) {
    if (i.status && !["active", "churned", "paused"].includes(i.status))
      throw new AppError("VALIDATION", "Status aceitos: active, churned, paused.");
    await this.http.patch(c, `/customers/${id(cid)}`, {
      name: i.name,
      segment: i.segment,
      mrrCents: i.mrrCents,
      status: i.status,
      ownerUserId: i.ownerUserId,
    });
    return this.getCustomer(c, cid);
  }

  async searchContacts(
    c: CallContext,
    q: { customerId?: string; q?: string; limit: number },
  ): Promise<Page<Contact>> {
    if (!q.customerId)
      throw new AppError(
        "VALIDATION",
        "No Customer Intelligence os contatos são consultados por cliente: informe cliente_id (use buscar_clientes para achar o id).",
      );
    const all = await this.http.get<SciContact[]>(c, `/customers/${id(q.customerId)}/contacts`);
    const term = q.q?.toLowerCase();
    const items = all
      .filter((x) => !term || [x.name, x.email, x.jobTitle].some((v) => v?.toLowerCase().includes(term)))
      .slice(0, q.limit);
    return { items, total: items.length };
  }

  async listPipelines(c: CallContext): Promise<Pipeline[]> {
    const r = await this.http.get<SciPipeline[]>(c, "/pipelines");
    return r.map((p) => ({
      id: p.id,
      name: p.name,
      readOnly: !!p.source,
      stages: p.stages.map((s) => ({ id: s.id, name: s.name, kind: s.kind })),
    }));
  }

  private deal(x: SciDeal, pipes: Pipeline[]): Deal {
    const p = pipes.find((pp) => pp.id === x.pipelineId);
    return {
      id: x.id,
      title: x.title,
      customerId: x.customerId,
      customerName: x.customerName,
      pipelineId: x.pipelineId,
      pipelineName: p?.name ?? null,
      stageId: x.stageId,
      stageName: p?.stages.find((s) => s.id === x.stageId)?.name ?? null,
      status: x.status,
      amountCents: x.amountCents,
      ownerName: x.ownerName,
      expectedCloseDate: x.expectedCloseDate,
      createdAt: x.createdAt,
      closedAt: x.closedAt,
      stageChangedAt: x.stageChangedAt,
      customerHealth: x.customerHealth,
    };
  }

  async searchDeals(c: CallContext, q: DealQuery): Promise<Page<Deal>> {
    const pipes = await this.listPipelines(c);
    let raw: SciDeal[];
    if (q.customerId) {
      raw = await this.http.get<SciDeal[]>(c, `/customers/${id(q.customerId)}/deals`);
      if (q.pipelineId) raw = raw.filter((d) => d.pipelineId === q.pipelineId);
    } else {
      const target = q.pipelineId
        ? pipes.filter((p) => p.id === q.pipelineId)
        : pipes.slice(0, MAX_PIPELINES);
      if (q.pipelineId && !target.length)
        throw new AppError("NOT_FOUND", "Funil não encontrado nesta empresa.");
      const boards = await Promise.all(
        target.map((p) => this.http.get<{ deals: SciDeal[] }>(c, `/pipelines/${id(p.id)}/board`, { q: q.q })),
      );
      raw = boards.flatMap((b) => b.deals);
    }
    const term = q.customerId ? q.q?.toLowerCase() : undefined;
    const all = raw
      .filter((d) => !q.status || d.status === q.status)
      .filter((d) => !term || `${d.title} ${d.customerName}`.toLowerCase().includes(term));
    return { items: all.slice(0, q.limit).map((d) => this.deal(d, pipes)), total: all.length };
  }
  async getDeal(c: CallContext, did: string) {
    const [d, pipes] = await Promise.all([
      this.http.get<SciDeal>(c, `/deals/${id(did)}`),
      this.listPipelines(c),
    ]);
    return this.deal(d, pipes);
  }
  async createDeal(c: CallContext, i: DealInput) {
    const r = await this.http.post<{ id: string }>(c, "/deals", {
      pipelineId: i.pipelineId,
      stageId: i.stageId,
      customerId: i.customerId,
      title: i.title,
      amountCents: i.amountCents,
      expectedCloseDate: i.expectedCloseDate,
      description: i.description,
      ownerUserId: i.ownerUserId,
    });
    return this.getDeal(c, r.id);
  }
  async updateDeal(c: CallContext, did: string, i: DealInput) {
    if (i.pipelineId)
      throw new AppError("VALIDATION", "Mudar o negócio de funil não é suportado; crie um novo negócio.");
    const fields = {
      title: i.title,
      customerId: i.customerId,
      amountCents: i.amountCents,
      expectedCloseDate: i.expectedCloseDate,
      description: i.description,
      ownerUserId: i.ownerUserId,
    };
    if (Object.values(fields).some((v) => v !== undefined))
      await this.http.patch(c, `/deals/${id(did)}`, fields);
    if (i.stageId) await this.http.post(c, `/deals/${id(did)}/move`, { stageId: i.stageId, position: 0 });
    return this.getDeal(c, did);
  }

  private task(x: SciTask): Task {
    return {
      id: x.id,
      title: x.title,
      description: x.description,
      customerId: x.customerId,
      customerName: x.customerName,
      ownerName: x.ownerName,
      status: x.status,
      priority: x.priority,
      dueDate: x.dueDate,
      createdAt: x.createdAt,
      completedAt: x.completedAt,
    };
  }
  async searchTasks(c: CallContext, q: TaskQuery): Promise<Page<Task>> {
    const r = await this.http.get<SciTask[]>(c, "/tasks", { customerId: q.customerId, status: q.status });
    return { items: r.slice(0, q.limit).map((x) => this.task(x)), total: r.length };
  }
  async createTask(c: CallContext, i: TaskInput) {
    if (i.status && i.status !== "pending")
      throw new AppError(
        "VALIDATION",
        "A tarefa nasce pendente; altere o status depois com atualizar_tarefa.",
      );
    const r = await this.http.post<SciTask>(c, "/tasks", {
      title: i.title,
      description: i.description,
      customerId: i.customerId,
      ownerUserId: i.ownerUserId,
      dueDate: i.dueDate,
      priority: i.priority ?? "medium",
    });
    return this.task(r);
  }
  async updateTask(c: CallContext, tid: string, i: TaskInput) {
    if (i.description !== undefined || i.customerId !== undefined)
      throw new AppError(
        "VALIDATION",
        "O Customer Intelligence não permite alterar descrição ou cliente de uma tarefa.",
      );
    const r = await this.http.patch<SciTask>(c, `/tasks/${id(tid)}`, {
      title: i.title,
      status: i.status,
      ownerUserId: i.ownerUserId,
      dueDate: i.dueDate,
      priority: i.priority,
    });
    return this.task(r);
  }

  async getIndicators(c: CallContext, q: PeriodQuery): Promise<Indicators> {
    const r = await this.http.get<{ period: { from: string; to: string }; kpis: SciBiKpi[] }>(
      c,
      "/reports/bi",
      {
        from: q.from,
        to: q.to,
      },
    );
    return {
      periodFrom: r.period.from,
      periodTo: r.period.to,
      items: r.kpis.map((k) => ({
        key: k.key,
        label: KPI[k.key]?.label ?? k.key,
        value: k.value,
        unit: KPI[k.key]?.unit ?? "other",
        previous: k.comparison?.previous ?? null,
        source: k.source,
      })),
    };
  }

  async getHealthScores(c: CallContext, q: { customerId?: string; limit: number }): Promise<HealthScore[]> {
    if (q.customerId) {
      const [h, cust] = await Promise.all([
        this.http.get<{ current: SciHealthSnapshot | null; history: SciHealthSnapshot[] }>(
          c,
          `/customers/${id(q.customerId)}/health`,
        ),
        this.http.get<SciCustomer>(c, `/customers/${id(q.customerId)}`),
      ]);
      const prev = h.history.find((x) => x.id !== h.current?.id && x.score != null);
      return [
        {
          customerId: q.customerId,
          customerName: cust.name,
          score: h.current?.score ?? null,
          classification: h.current?.classification ?? null,
          trend: h.current?.score != null && prev?.score != null ? h.current.score - prev.score : null,
          lastInteractionAt: h.current?.createdAt ?? null,
          openRisks: null,
          mrrCents: cust.mrrCents,
          factors: (h.current?.factors ?? []).map((f) => ({ indicator: f.indicator, score: f.score })),
        },
      ];
    }
    const rows = await this.http.get<SciHealthRow[]>(c, "/health/customers");
    return rows.slice(0, q.limit).map((r) => ({
      customerId: r.customerId,
      customerName: r.customerName,
      score: r.score,
      classification: r.classification,
      trend: r.trend,
      lastInteractionAt: r.lastMeetingAt,
      openRisks: r.openRisks,
      mrrCents: r.mrrCents,
      factors: [],
    }));
  }

  async getChurnSignals(
    c: CallContext,
    q: { customerId?: string; includeResolved?: boolean },
  ): Promise<ChurnSignal[]> {
    const r = await this.http.get<
      {
        id: string;
        customerId: string;
        customerName: string;
        factorLabel: string;
        severity: ChurnSignal["severity"];
        status: string;
        recommendation: string;
        revenueAtRiskCents: number | null;
        lastSeenAt: string;
      }[]
    >(c, "/churn-signals", { customerId: q.customerId });
    return r
      .filter((s) => q.includeResolved || s.status !== "resolved")
      .map((s) => ({
        id: s.id,
        customerId: s.customerId,
        customerName: s.customerName,
        factor: s.factorLabel,
        severity: s.severity,
        status: s.status,
        recommendation: s.recommendation,
        revenueAtRiskCents: s.revenueAtRiskCents,
        lastSeenAt: s.lastSeenAt,
      }));
  }

  async getCustomerHistory(c: CallContext, customerId: string, limit: number): Promise<HistoryEvent[]> {
    // Fonte sem permissão para este usuário é omitida (não falha a consulta toda)
    const optional = <T>(p: Promise<T>, fallback: T) =>
      p.catch((e: unknown) => {
        if (e instanceof AppError && e.code === "FORBIDDEN") return fallback;
        throw e;
      });
    const cid = id(customerId);
    await this.http.get(c, `/customers/${cid}`); // 404 claro se o cliente não for desta empresa
    const [meetings, health, deals, tasks] = await Promise.all([
      optional(this.http.get<SciMeeting[]>(c, "/meetings", { customerId, limit: 100 }), []),
      optional(this.http.get<{ history: SciHealthSnapshot[] }>(c, `/customers/${cid}/health`), {
        history: [] as SciHealthSnapshot[],
      }),
      optional(this.http.get<SciDeal[]>(c, `/customers/${cid}/deals`), []),
      optional(this.http.get<SciTask[]>(c, "/tasks", { customerId }), []),
    ]);
    const ev: HistoryEvent[] = [];
    for (const m of meetings)
      ev.push({
        at: m.endedAt ?? m.startedAt ?? m.createdAt,
        type: "reuniao",
        title: m.title ?? `Reunião (${m.meetingType})`,
        details:
          [m.status, m.playbookName && `playbook ${m.playbookName}`, m.ownerName]
            .filter(Boolean)
            .join(" · ") || null,
        sourceId: m.id,
      });
    for (const h of health.history)
      if (h.score != null)
        ev.push({
          at: h.createdAt,
          type: "health_score",
          title: `Health score ${Math.round(h.score)}/100`,
          details: h.classification,
          sourceId: h.meetingId,
        });
    for (const d of deals) {
      ev.push({ at: d.createdAt, type: "negocio_criado", title: d.title, details: null, sourceId: d.id });
      if (d.closedAt)
        ev.push({
          at: d.closedAt,
          type: d.status === "won" ? "negocio_ganho" : "negocio_perdido",
          title: d.title,
          details: d.amountCents != null ? `${(d.amountCents / 100).toFixed(2)} BRL` : null,
          sourceId: d.id,
        });
    }
    for (const t of tasks) {
      ev.push({
        at: t.createdAt,
        type: "tarefa_criada",
        title: t.title,
        details: t.dueDate ? `prazo ${t.dueDate}` : null,
        sourceId: t.id,
      });
      if (t.completedAt)
        ev.push({
          at: t.completedAt,
          type: "tarefa_concluida",
          title: t.title,
          details: null,
          sourceId: t.id,
        });
    }
    return ev.sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
  }
}
