import type { z } from "zod";
import {
  ChurnSignalSchema,
  ContactSchema,
  CustomerSchema,
  DealSchema,
  HealthScoreSchema,
  HistoryEventSchema,
  IndicatorsSchema,
  PipelineSchema,
  TaskSchema,
  pageOf,
} from "../../schemas/domain.js";
import { AppError, notConfigured } from "../../utils/errors.js";
import type { CallContext, DealQuery, SystemAdapter, TaskQuery } from "../adapter.js";
import type { HttpClient, Query } from "../http-client.js";
import { guardTenant } from "../tenant-guard.js";
import { fillPath, type Endpoint, type Operation } from "./endpoints.js";

const LABEL: Record<Operation, string> = {
  "customers.search": "A busca de clientes",
  "customers.get": "A consulta de cliente",
  "customers.create": "A criação de cliente",
  "customers.update": "A atualização de cliente",
  "contacts.search": "A busca de contatos",
  "pipelines.list": "A consulta de funis",
  "deals.search": "A busca de negócios",
  "deals.get": "A consulta de negócio",
  "deals.create": "A criação de negócio",
  "deals.update": "A atualização de negócio",
  "tasks.search": "A busca de tarefas",
  "tasks.create": "A criação de tarefa",
  "tasks.update": "A atualização de tarefa",
  "indicators.get": "A consulta de indicadores",
  "health.list": "A consulta de health score",
  "churn.list": "A consulta de sinais de churn",
  "history.get": "A consulta de histórico",
};

/**
 * Adaptador do contrato REST genérico: a API do sistema já responde no formato normalizado
 * (docs/CONTRATO-API.md). Toda resposta é validada e passa pelo filtro de empresa.
 */
export class GenericAdapter implements SystemAdapter {
  readonly name = "generic";
  constructor(
    private readonly http: HttpClient,
    private readonly endpoints: Record<Operation, Endpoint | null>,
  ) {}

  private async call<S extends z.ZodTypeAny>(
    c: CallContext,
    op: Operation,
    schema: S,
    opts: { id?: string; query?: Query; body?: unknown } = {},
  ): Promise<z.infer<S>> {
    const ep = this.endpoints[op];
    if (!ep) throw notConfigured(LABEL[op]);
    const raw = await this.http.request<unknown>(c, ep.method, fillPath(ep.path, opts.id), {
      query: opts.query,
      body: opts.body,
    });
    guardTenant(c, raw);
    const parsed = schema.safeParse(raw);
    if (!parsed.success)
      throw new AppError(
        "UPSTREAM",
        `${LABEL[op]} retornou dados fora do contrato esperado.`,
        undefined,
        parsed.error.issues.slice(0, 5),
      );
    return parsed.data;
  }

  searchCustomers(c: CallContext, q: { q?: string; status?: string; limit: number; offset: number }) {
    return this.call(c, "customers.search", pageOf(CustomerSchema), { query: q });
  }
  getCustomer(c: CallContext, id: string) {
    return this.call(c, "customers.get", CustomerSchema, { id });
  }
  createCustomer(c: CallContext, body: object) {
    return this.call(c, "customers.create", CustomerSchema, { body });
  }
  updateCustomer(c: CallContext, id: string, body: object) {
    return this.call(c, "customers.update", CustomerSchema, { id, body });
  }
  searchContacts(c: CallContext, q: { customerId?: string; q?: string; limit: number }) {
    return this.call(c, "contacts.search", pageOf(ContactSchema), { query: q });
  }
  listPipelines(c: CallContext) {
    return this.call(c, "pipelines.list", PipelineSchema.array());
  }
  searchDeals(c: CallContext, q: DealQuery) {
    return this.call(c, "deals.search", pageOf(DealSchema), { query: { ...q } });
  }
  getDeal(c: CallContext, id: string) {
    return this.call(c, "deals.get", DealSchema, { id });
  }
  createDeal(c: CallContext, body: object) {
    return this.call(c, "deals.create", DealSchema, { body });
  }
  updateDeal(c: CallContext, id: string, body: object) {
    return this.call(c, "deals.update", DealSchema, { id, body });
  }
  searchTasks(c: CallContext, q: TaskQuery) {
    return this.call(c, "tasks.search", pageOf(TaskSchema), { query: { ...q } });
  }
  createTask(c: CallContext, body: object) {
    return this.call(c, "tasks.create", TaskSchema, { body });
  }
  updateTask(c: CallContext, id: string, body: object) {
    return this.call(c, "tasks.update", TaskSchema, { id, body });
  }
  getIndicators(c: CallContext, q: { from?: string; to?: string }) {
    return this.call(c, "indicators.get", IndicatorsSchema, { query: q });
  }
  getHealthScores(c: CallContext, q: { customerId?: string; limit: number }) {
    return this.call(c, "health.list", HealthScoreSchema.array(), { query: q });
  }
  getChurnSignals(c: CallContext, q: { customerId?: string; includeResolved?: boolean }) {
    return this.call(c, "churn.list", ChurnSignalSchema.array(), { query: q });
  }
  getCustomerHistory(c: CallContext, customerId: string, limit: number) {
    return this.call(c, "history.get", HistoryEventSchema.array(), { id: customerId, query: { limit } });
  }
}
