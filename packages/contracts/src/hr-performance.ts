import { z } from "zod";
import { Uuid } from "./common.js";

/**
 * RH — Etapa 3: avaliação de desempenho, matriz 9Box e metas.
 * Mesmo escopo da ficha: RH vê todos; gestor, a equipe direta e indireta; colaborador, a si mesmo.
 * Nada é estimado: notas, posições e resultados só existem quando alguém os registra.
 */

const Score = z.number().min(1).max(5).multipleOf(0.1);

// --- Ciclos e avaliações -----------------------------------------------------------
export const REVIEW_STATUSES = ["pending", "self_done", "completed"] as const;
export const ReviewStatus = z.enum(REVIEW_STATUSES);
export type ReviewStatus = z.infer<typeof ReviewStatus>;
export const REVIEW_STATUS_LABELS: Record<ReviewStatus, string> = {
  pending: "Aguardando autoavaliação",
  self_done: "Aguardando gestor",
  completed: "Concluída",
};

export const ReviewCycle = z.object({
  id: Uuid,
  name: z.string(),
  startsOn: z.string().nullable(),
  endsOn: z.string().nullable(),
  status: z.enum(["open", "closed"]),
  /** Contagens no escopo de quem consulta. */
  total: z.number().int(),
  completed: z.number().int(),
  selfDone: z.number().int(),
});
export type ReviewCycle = z.infer<typeof ReviewCycle>;

export const CreateCycleRequest = z.object({
  name: z.string().trim().min(1).max(80),
  startsOn: z.iso.date().nullable().optional(),
  endsOn: z.iso.date().nullable().optional(),
  /** Cria uma avaliação para cada colaborador ativo (padrão). */
  includeAllActive: z.boolean().default(true),
});

export const Review = z.object({
  id: Uuid,
  cycleId: Uuid,
  cycleName: z.string(),
  cycleStatus: z.enum(["open", "closed"]),
  employeeId: Uuid,
  employeeName: z.string(),
  departmentName: z.string().nullable(),
  relation: z.enum(["self", "team", "hr"]),
  status: ReviewStatus,
  /** null quando ainda não enviada, ou quando quem consulta não pode vê-la. */
  selfScore: z.number().nullable(),
  selfComment: z.string().nullable(),
  managerScore: z.number().nullable(),
  highlightCompetency: z.string().nullable(),
  developCompetency: z.string().nullable(),
  summary: z.string().nullable(),
  reviewerName: z.string().nullable(),
  completedAt: z.string().nullable(),
  canSelfReview: z.boolean(),
  canManagerReview: z.boolean(),
});
export type Review = z.infer<typeof Review>;

export const SelfReviewRequest = z.object({
  score: Score,
  comment: z.string().trim().max(3000).nullable().optional(),
});
export const ManagerReviewRequest = z.object({
  score: Score,
  highlightCompetencyId: Uuid.nullable().optional(),
  developCompetencyId: Uuid.nullable().optional(),
  summary: z.string().trim().min(1).max(3000),
});

// --- 9Box -------------------------------------------------------------------------
export type NineBoxBand = "low" | "medium" | "high";
/** Faixas da matriz: abaixo de 3 é baixo; de 3 a 3,9 é médio; 4 ou mais é alto. */
export function nineBoxBand(v: number): NineBoxBand {
  return v < 3 ? "low" : v < 4 ? "medium" : "high";
}
export const NINEBOX_BAND_LABELS: Record<NineBoxBand, string> = {
  low: "Baixo",
  medium: "Médio",
  high: "Alto",
};
/** Nome de cada quadrante (desempenho × potencial). */
export const NINEBOX_LABELS: Record<`${NineBoxBand}-${NineBoxBand}`, string> = {
  "low-low": "Insuficiente",
  "low-medium": "Questionável",
  "low-high": "Enigma",
  "medium-low": "Eficaz",
  "medium-medium": "Mantenedor",
  "medium-high": "Forte desempenho em formação",
  "high-low": "Especialista",
  "high-medium": "Alto desempenho",
  "high-high": "Talento",
};
/** Encaminhamento sugerido para a conversa. Não decide promoção, mérito nem desligamento. */
export function nineBoxSuggestion(performance: number, potential: number): string {
  const p = nineBoxBand(performance);
  const q = nineBoxBand(potential);
  if (p === "high" && q === "high") return "Plano de sucessão e desafios estratégicos";
  if (p === "low") return "PDI focado em performance";
  return "Acompanhamento e desenvolvimento";
}
export const NINEBOX_DISCLAIMER =
  "A 9Box apoia a conversa de calibragem entre líderes. Ela não decide sozinha promoção, mérito ou desligamento, e não é exibida para a própria pessoa.";

export const NineBoxPlacement = z.object({
  id: Uuid,
  employeeId: Uuid,
  employeeName: z.string(),
  departmentName: z.string().nullable(),
  positionTitle: z.string().nullable(),
  performance: z.number(),
  potential: z.number(),
  notes: z.string().nullable(),
  source: z.enum(["manual", "imported"]),
  placedByName: z.string().nullable(),
  placedAt: z.string(),
  canPlace: z.boolean(),
});
export type NineBoxPlacement = z.infer<typeof NineBoxPlacement>;

export const NineBoxBoard = z.object({
  placements: z.array(NineBoxPlacement),
  /** Pessoas do escopo (exceto quem consulta) ainda sem posição. */
  unplaced: z.array(
    z.object({ employeeId: Uuid, employeeName: z.string(), lastManagerScore: z.number().nullable() }),
  ),
});
export type NineBoxBoard = z.infer<typeof NineBoxBoard>;

export const PlaceNineBoxRequest = z.object({
  employeeId: Uuid,
  performance: Score,
  potential: Score,
  notes: z.string().trim().max(2000).nullable().optional(),
});

// --- Metas ------------------------------------------------------------------------
export const Goal = z.object({
  id: Uuid,
  employeeId: Uuid,
  employeeName: z.string(),
  departmentName: z.string().nullable(),
  period: z.string(),
  indicator: z.string(),
  target: z.number(),
  actual: z.number().nullable(),
  /** realizado ÷ meta × 100, arredondado; null sem realizado. */
  attainmentPct: z.number().nullable(),
  status: z.enum(["active", "cancelled"]),
  updatedAt: z.string(),
  canManage: z.boolean(),
  canUpdateActual: z.boolean(),
});
export type Goal = z.infer<typeof Goal>;

export const CreateGoalRequest = z.object({
  employeeId: Uuid,
  period: z.string().trim().min(1).max(40),
  indicator: z.string().trim().min(1).max(160),
  target: z.number().positive().max(999_999_999_999),
  actual: z.number().min(0).max(999_999_999_999).nullable().optional(),
});
export const UpdateGoalRequest = z.object({
  indicator: z.string().trim().min(1).max(160).optional(),
  period: z.string().trim().min(1).max(40).optional(),
  target: z.number().positive().max(999_999_999_999).optional(),
  actual: z.number().min(0).max(999_999_999_999).nullable().optional(),
  status: z.enum(["active", "cancelled"]).optional(),
});

/** Resumo de desempenho na ficha. */
export const EmployeePerformance = z.object({
  reviews: z.array(Review),
  goals: z.array(Goal),
  /** null quando não há posição ou quando quem consulta não pode vê-la (a própria pessoa nunca vê). */
  ninebox: NineBoxPlacement.nullable(),
});
export type EmployeePerformance = z.infer<typeof EmployeePerformance>;
