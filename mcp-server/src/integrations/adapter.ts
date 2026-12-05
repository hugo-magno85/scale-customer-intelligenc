import type {
  ChurnSignal,
  Contact,
  Customer,
  CustomerInput,
  Deal,
  DealInput,
  HealthScore,
  HistoryEvent,
  Indicators,
  Page,
  Pipeline,
  Task,
  TaskInput,
} from "../types/domain.js";
import type { Identity } from "../types/identity.js";

/** Contexto de cada chamada: identidade (empresa e usuário) e id da requisição para rastreio. */
export interface CallContext {
  identity: Identity;
  requestId: string;
  signal?: AbortSignal;
}

export interface CustomerQuery {
  q?: string;
  status?: string;
  limit: number;
  offset: number;
}
export interface DealQuery {
  q?: string;
  customerId?: string;
  pipelineId?: string;
  status?: "open" | "won" | "lost";
  limit: number;
}
export interface TaskQuery {
  customerId?: string;
  status?: string;
  limit: number;
}
export interface PeriodQuery {
  from?: string;
  to?: string;
}

/**
 * Operações que o MCP sabe pedir a um sistema. Cada sistema integrado implementa este contrato
 * (ver docs/CONTRATO-API.md). Operação sem endpoint no sistema deve lançar AppError NOT_CONFIGURED.
 */
export interface SystemAdapter {
  readonly name: string;
  searchCustomers(c: CallContext, q: CustomerQuery): Promise<Page<Customer>>;
  getCustomer(c: CallContext, id: string): Promise<Customer>;
  createCustomer(c: CallContext, input: CustomerInput): Promise<Customer>;
  updateCustomer(c: CallContext, id: string, input: CustomerInput): Promise<Customer>;
  searchContacts(
    c: CallContext,
    q: { customerId?: string; q?: string; limit: number },
  ): Promise<Page<Contact>>;
  listPipelines(c: CallContext): Promise<Pipeline[]>;
  searchDeals(c: CallContext, q: DealQuery): Promise<Page<Deal>>;
  getDeal(c: CallContext, id: string): Promise<Deal>;
  createDeal(c: CallContext, input: DealInput): Promise<Deal>;
  updateDeal(c: CallContext, id: string, input: DealInput): Promise<Deal>;
  searchTasks(c: CallContext, q: TaskQuery): Promise<Page<Task>>;
  createTask(c: CallContext, input: TaskInput): Promise<Task>;
  updateTask(c: CallContext, id: string, input: TaskInput): Promise<Task>;
  getIndicators(c: CallContext, q: PeriodQuery): Promise<Indicators>;
  getHealthScores(c: CallContext, q: { customerId?: string; limit: number }): Promise<HealthScore[]>;
  getChurnSignals(
    c: CallContext,
    q: { customerId?: string; includeResolved?: boolean },
  ): Promise<ChurnSignal[]>;
  getCustomerHistory(c: CallContext, customerId: string, limit: number): Promise<HistoryEvent[]>;
}
