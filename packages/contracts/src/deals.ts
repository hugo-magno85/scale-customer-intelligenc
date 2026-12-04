import { z } from "zod";
import { HealthClass } from "./customers.js";
import { Uuid } from "./common.js";

/** Funil de negócios (kanban): cada card é um negócio ligado a um cliente da carteira. */
export const StageKind = z.enum(["open", "won", "lost"]);
export type StageKind = z.infer<typeof StageKind>;
export const STAGE_KIND_LABELS: Record<StageKind, string> = {
  open: "Em andamento",
  won: "Ganho",
  lost: "Perdido",
};

const Color = z.string().regex(/^#[0-9A-Fa-f]{6}$/, "cor no formato #RRGGBB");
const Name = (max: number) => z.string().trim().min(1).max(max);

export const PipelineStage = z.object({
  id: Uuid,
  pipelineId: Uuid,
  name: z.string(),
  color: z.string(),
  kind: StageKind,
  position: z.number().int(),
});
export type PipelineStage = z.infer<typeof PipelineStage>;

/** Origem do funil/negócio: null = criado na plataforma; "bitrix24" = espelho do CRM. */
export const DealSource = z.enum(["bitrix24"]).nullable();

export const Pipeline = z.object({
  id: Uuid,
  name: z.string(),
  source: DealSource,
  position: z.number().int(),
  stages: z.array(PipelineStage),
  openDeals: z.number().int(),
});
export type Pipeline = z.infer<typeof Pipeline>;

export const CreatePipelineRequest = z.object({
  name: Name(80),
  stages: z
    .array(z.object({ name: Name(60), kind: StageKind.default("open"), color: Color.optional() }))
    .min(1)
    .max(20),
});
export const UpdatePipelineRequest = z.object({ name: Name(80) });

export const CreateStageRequest = z.object({
  name: Name(60),
  kind: StageKind.default("open"),
  color: Color.optional(),
});
export const UpdateStageRequest = z
  .object({
    name: Name(60).optional(),
    color: Color.optional(),
    kind: StageKind.optional(),
    position: z.number().int().min(0).max(1000).optional(),
    archived: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "nada para alterar");

export const DealStatus = StageKind;
export const Deal = z.object({
  id: Uuid,
  pipelineId: Uuid,
  stageId: Uuid,
  customerId: Uuid,
  customerName: z.string(),
  /** Saúde mais recente do cliente (null quando ainda não há análise). */
  customerHealth: HealthClass.nullable(),
  /** Nota de saúde (0–100) da última análise de call do cliente e a anterior, para a tendência. */
  customerScore: z.number().min(0).max(100).nullable(),
  customerScorePrev: z.number().min(0).max(100).nullable(),
  /** Calls analisadas do cliente e a data da última. */
  customerCalls: z.number().int().min(0),
  customerLastCallAt: z.string().datetime().nullable(),
  title: z.string(),
  ownerUserId: Uuid.nullable(),
  ownerName: z.string().nullable(),
  amountCents: z.number().int().nullable(),
  expectedCloseDate: z.string().nullable(),
  description: z.string().nullable(),
  status: DealStatus,
  closedAt: z.string().nullable(),
  stageChangedAt: z.string(),
  position: z.number(),
  archived: z.boolean(),
  source: DealSource,
  /** Link do negócio no CRM (quando espelhado). */
  externalUrl: z.string().nullable(),
  syncedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Deal = z.infer<typeof Deal>;

export const Board = z.object({ pipeline: Pipeline, deals: z.array(Deal) });
export type Board = z.infer<typeof Board>;

export const BoardQuery = z.object({
  ownerUserId: Uuid.optional(),
  customerId: Uuid.optional(),
  q: z.string().trim().max(100).optional(),
});

const Money = z.number().int().min(0).max(1_000_000_000_00);
const DateOnly = z.iso.date();

export const CreateDealRequest = z.object({
  pipelineId: Uuid,
  stageId: Uuid,
  customerId: Uuid,
  title: Name(160),
  ownerUserId: Uuid.nullable().optional(),
  amountCents: Money.nullable().optional(),
  expectedCloseDate: DateOnly.nullable().optional(),
  description: z.string().trim().max(5000).nullable().optional(),
});
export const UpdateDealRequest = z
  .object({
    title: Name(160).optional(),
    customerId: Uuid.optional(),
    ownerUserId: Uuid.nullable().optional(),
    amountCents: Money.nullable().optional(),
    expectedCloseDate: DateOnly.nullable().optional(),
    description: z.string().trim().max(5000).nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "nada para alterar");
export const MoveDealRequest = z.object({ stageId: Uuid, position: z.number().finite() });
export const DealCommentRequest = z.object({ text: z.string().trim().min(1).max(4000) });

export const DealEvent = z.object({
  id: Uuid,
  type: z.enum(["created", "moved", "updated", "comment", "archived", "restored"]),
  body: z.string().nullable(),
  data: z.record(z.string(), z.unknown()),
  actorName: z.string().nullable(),
  createdAt: z.string(),
});
export type DealEvent = z.infer<typeof DealEvent>;

export const DealDetail = Deal.extend({ events: z.array(DealEvent) });
export type DealDetail = z.infer<typeof DealDetail>;
