import { z } from "zod";
import { Uuid } from "./common.js";
import { HealthClass } from "./customers.js";
import { ReportFilters } from "./reports.js";

/**
 * Último contato e inatividade da carteira.
 *  - Contato = reunião realizada com o cliente (início da reunião) ou contato registrado
 *    (ligação, WhatsApp, e-mail, vídeo, visita, outro).
 *  - Premissa: todo cliente ativo precisa ser contatado. Quem nunca foi contatado conta como
 *    inativo desde o início da relação (ou o cadastro, se não houver data de início).
 *  - Meta de contato: `contactGoalDays` nas configurações de saúde do tenant (padrão 30 dias).
 *    Passar da meta é um indicador próprio ("acima da meta").
 */
export const TOUCHPOINT_CHANNELS = ["call", "whatsapp", "email", "video", "in_person", "other"] as const;
export const TouchpointChannel = z.enum(TOUCHPOINT_CHANNELS);
export type TouchpointChannel = z.infer<typeof TouchpointChannel>;

export const TOUCHPOINT_CHANNEL_LABELS: Record<TouchpointChannel, string> = {
  call: "Ligação",
  whatsapp: "WhatsApp",
  email: "E-mail",
  video: "Videochamada",
  in_person: "Visita / presencial",
  other: "Outro",
};

export const DEFAULT_CONTACT_GOAL_DAYS = 30;

export const Touchpoint = z.object({
  id: Uuid,
  customerId: Uuid,
  channel: TouchpointChannel,
  occurredAt: z.string(),
  note: z.string().nullable(),
  createdBy: Uuid.nullable(),
  createdByName: z.string().nullable(),
  createdAt: z.string(),
});
export type Touchpoint = z.infer<typeof Touchpoint>;

export const CreateTouchpointRequest = z.object({
  channel: TouchpointChannel,
  /** Quando o contato aconteceu. Ausente = agora. Não pode estar no futuro. */
  occurredAt: z.iso.datetime({ offset: true }).optional(),
  note: z.string().trim().max(1000).nullish(),
});
export type CreateTouchpointRequest = z.infer<typeof CreateTouchpointRequest>;

export const LastContactSource = z.enum(["meeting", "touchpoint"]);

/** Último contato de um cliente (o mais recente entre reuniões e contatos registrados). */
export const CustomerLastContact = z.object({
  lastContactAt: z.string().nullable(),
  lastContactSource: LastContactSource.nullable(),
  lastContactChannel: z.string().nullable(),
  /** Dias desde o último contato; sem contato, dias desde o início da relação. */
  daysInactive: z.number().int().nullable(),
  neverContacted: z.boolean(),
  overGoal: z.boolean(),
  goalDays: z.number().int(),
});
export type CustomerLastContact = z.infer<typeof CustomerLastContact>;

export const InactivityFilters = ReportFilters.omit({ from: true, to: true });
export type InactivityFilters = z.infer<typeof InactivityFilters>;

export const InactivityCustomer = z.object({
  id: Uuid,
  name: z.string(),
  segment: z.string().nullable(),
  ownerName: z.string().nullable(),
  mrrCents: z.number().nullable(),
  healthClass: HealthClass.nullable(),
  lastContactAt: z.string().nullable(),
  lastContactSource: LastContactSource.nullable(),
  lastContactChannel: z.string().nullable(),
  daysInactive: z.number().int(),
  neverContacted: z.boolean(),
  overGoal: z.boolean(),
});
export type InactivityCustomer = z.infer<typeof InactivityCustomer>;

export const ReportInactivity = z.object({
  asOf: z.string(),
  goalDays: z.number().int(),
  activeCustomers: z.number().int(),
  contacted: z.number().int(),
  neverContacted: z.number().int(),
  /** Média de dias sem contato de toda a carteira ativa (nunca contatados incluídos). */
  avgDaysInactive: z.number().nullable(),
  medianDaysInactive: z.number().nullable(),
  withinGoal: z.number().int(),
  overGoal: z.number().int(),
  /** Acima da meta ÷ carteira ativa (0–1). */
  overGoalShare: z.number().nullable(),
  /** Receita mensal (centavos) dos clientes acima da meta; null quando nenhum tem MRR. */
  overGoalMrrCents: z.number().nullable(),
  buckets: z.array(
    z.object({
      key: z.string(),
      label: z.string(),
      min: z.number().int(),
      max: z.number().int().nullable(),
      customers: z.number().int(),
    }),
  ),
  byOwner: z.array(
    z.object({
      ownerUserId: Uuid.nullable(),
      ownerName: z.string().nullable(),
      customers: z.number().int(),
      avgDaysInactive: z.number().nullable(),
      overGoal: z.number().int(),
    }),
  ),
  /** Fim de cada um dos últimos 6 meses (o último ponto é hoje), com a carteira ativa de hoje. */
  series: z.array(
    z.object({ date: z.string(), avgDaysInactive: z.number().nullable(), overGoal: z.number().int() }),
  ),
  /** Clientes ordenados do mais inativo para o menos inativo (até 200). */
  customers: z.array(InactivityCustomer),
  filtersApplied: InactivityFilters,
});
export type ReportInactivity = z.infer<typeof ReportInactivity>;
