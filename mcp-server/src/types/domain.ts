/**
 * Modelo de dados normalizado que as ferramentas usam, independente do sistema integrado.
 * Cada adaptador converte as respostas da API do sistema para estes tipos.
 * Valores monetários em centavos (inteiros) para não perder precisão.
 */
export type HealthClass = "healthy" | "attention" | "high_risk";

export interface Page<T> {
  items: T[];
  total: number | null;
}

export interface Customer {
  id: string;
  name: string;
  segment: string | null;
  status: string | null;
  ownerName: string | null;
  mrrCents: number | null;
  createdAt: string | null;
  updatedAt: string | null;
  /** Empresa dona do registro, quando a API informa (verificado contra o token). */
  tenantId?: string;
}

export interface Contact {
  id: string;
  customerId: string | null;
  name: string;
  email: string | null;
  phone: string | null;
  jobTitle: string | null;
  tenantId?: string;
}

export interface PipelineStage {
  id: string;
  name: string;
  kind: "open" | "won" | "lost";
}
export interface Pipeline {
  id: string;
  name: string;
  stages: PipelineStage[];
  readOnly: boolean;
}

export interface Deal {
  id: string;
  title: string;
  customerId: string | null;
  customerName: string | null;
  pipelineId: string | null;
  pipelineName: string | null;
  stageId: string | null;
  stageName: string | null;
  status: "open" | "won" | "lost";
  amountCents: number | null;
  ownerName: string | null;
  expectedCloseDate: string | null;
  createdAt: string | null;
  closedAt: string | null;
  stageChangedAt: string | null;
  customerHealth: HealthClass | null;
  tenantId?: string;
}

export interface Task {
  id: string;
  title: string;
  description: string | null;
  customerId: string | null;
  customerName: string | null;
  ownerName: string | null;
  status: string;
  priority: string | null;
  dueDate: string | null;
  createdAt: string | null;
  completedAt: string | null;
  tenantId?: string;
}

export interface Indicator {
  key: string;
  label: string;
  value: number | null;
  unit: "count" | "cents" | "score_0_100" | "ratio" | "other";
  previous: number | null;
  source: string | null;
}
export interface Indicators {
  periodFrom: string | null;
  periodTo: string | null;
  items: Indicator[];
}

export interface HealthScore {
  customerId: string;
  customerName: string | null;
  /** 0–100 */
  score: number | null;
  classification: HealthClass | null;
  trend: number | null;
  lastInteractionAt: string | null;
  openRisks: number | null;
  mrrCents: number | null;
  factors: { indicator: string; score: number }[];
}

export interface ChurnSignal {
  id: string;
  customerId: string;
  customerName: string | null;
  factor: string;
  severity: "low" | "medium" | "high" | "critical";
  status: string;
  recommendation: string | null;
  revenueAtRiskCents: number | null;
  lastSeenAt: string | null;
}

export interface HistoryEvent {
  at: string;
  type: string;
  title: string;
  details: string | null;
  sourceId: string | null;
}

export interface CustomerInput {
  name?: string;
  segment?: string | null;
  mrrCents?: number | null;
  status?: string;
  ownerUserId?: string | null;
}
export interface DealInput {
  title?: string;
  customerId?: string;
  pipelineId?: string;
  stageId?: string;
  amountCents?: number | null;
  expectedCloseDate?: string | null;
  description?: string | null;
  ownerUserId?: string | null;
}
export interface TaskInput {
  title?: string;
  description?: string | null;
  customerId?: string | null;
  dueDate?: string | null;
  priority?: "high" | "medium" | "low";
  status?: "pending" | "in_progress" | "done" | "cancelled";
  ownerUserId?: string | null;
}
