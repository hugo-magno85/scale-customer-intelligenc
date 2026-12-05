import { z } from "zod";

/**
 * Validação das respostas do contrato genérico (docs/CONTRATO-API.md).
 * Campos opcionais viram null; campos extras são ignorados. Resposta fora do formato → erro UPSTREAM.
 */
const s = z.string();
const ns = z
  .string()
  .nullish()
  .transform((v) => v ?? null);
const nn = z
  .number()
  .nullish()
  .transform((v) => v ?? null);
const tenant = z.string().optional();
const Health = z
  .enum(["healthy", "attention", "high_risk"])
  .nullish()
  .transform((v) => v ?? null);

export const CustomerSchema = z.object({
  id: s,
  name: s,
  segment: ns,
  status: ns,
  ownerName: ns,
  mrrCents: nn,
  createdAt: ns,
  updatedAt: ns,
  tenantId: tenant,
});
export const ContactSchema = z.object({
  id: s,
  customerId: ns,
  name: s,
  email: ns,
  phone: ns,
  jobTitle: ns,
  tenantId: tenant,
});
export const PipelineSchema = z.object({
  id: s,
  name: s,
  readOnly: z.boolean().default(false),
  stages: z.array(z.object({ id: s, name: s, kind: z.enum(["open", "won", "lost"]).default("open") })),
  tenantId: tenant,
});
export const DealSchema = z.object({
  id: s,
  title: s,
  customerId: ns,
  customerName: ns,
  pipelineId: ns,
  pipelineName: ns,
  stageId: ns,
  stageName: ns,
  status: z.enum(["open", "won", "lost"]),
  amountCents: nn,
  ownerName: ns,
  expectedCloseDate: ns,
  createdAt: ns,
  closedAt: ns,
  stageChangedAt: ns,
  customerHealth: Health,
  tenantId: tenant,
});
export const TaskSchema = z.object({
  id: s,
  title: s,
  description: ns,
  customerId: ns,
  customerName: ns,
  ownerName: ns,
  status: s,
  priority: ns,
  dueDate: ns,
  createdAt: ns,
  completedAt: ns,
  tenantId: tenant,
});
export const IndicatorsSchema = z.object({
  periodFrom: ns,
  periodTo: ns,
  items: z.array(
    z.object({
      key: s,
      label: s,
      value: nn,
      unit: z.enum(["count", "cents", "score_0_100", "ratio", "other"]).default("other"),
      previous: nn,
      source: ns,
    }),
  ),
});
export const HealthScoreSchema = z.object({
  customerId: s,
  customerName: ns,
  score: nn,
  classification: Health,
  trend: nn,
  lastInteractionAt: ns,
  openRisks: nn,
  mrrCents: nn,
  factors: z.array(z.object({ indicator: s, score: z.number() })).default([]),
  tenantId: tenant,
});
export const ChurnSignalSchema = z.object({
  id: s,
  customerId: s,
  customerName: ns,
  factor: s,
  severity: z.enum(["low", "medium", "high", "critical"]),
  status: s,
  recommendation: ns,
  revenueAtRiskCents: nn,
  lastSeenAt: ns,
  tenantId: tenant,
});
export const HistoryEventSchema = z.object({
  at: s,
  type: s,
  title: s,
  details: ns,
  sourceId: ns,
});
export const pageOf = <T extends z.ZodTypeAny>(item: T) =>
  z.object({
    items: z.array(item),
    total: z
      .number()
      .int()
      .nullish()
      .transform((v) => v ?? null),
  });
