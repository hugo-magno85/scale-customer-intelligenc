import { z } from "zod";
import { Uuid } from "./common.js";

/**
 * RH — Etapa 2: competências, perfil comportamental, PDI, feedbacks e treinamentos.
 * Mesmo escopo da ficha: RH vê todos; gestor, a equipe direta e indireta; colaborador, a si mesmo.
 */

// --- Competências -------------------------------------------------------------
export const COMPETENCY_TYPES = ["technical", "behavioral"] as const;
export const CompetencyType = z.enum(COMPETENCY_TYPES);
export type CompetencyType = z.infer<typeof CompetencyType>;
export const COMPETENCY_TYPE_LABELS: Record<CompetencyType, string> = {
  technical: "Técnica",
  behavioral: "Comportamental",
};

export const Competency = z.object({
  id: Uuid,
  name: z.string(),
  type: CompetencyType,
  description: z.string().nullable(),
  positions: z.number().int(),
});
export type Competency = z.infer<typeof Competency>;

export const UpsertCompetencyRequest = z.object({
  name: z.string().trim().min(1).max(80),
  type: CompetencyType,
  description: z.string().trim().max(1000).nullable().optional(),
});
export type UpsertCompetencyRequest = z.infer<typeof UpsertCompetencyRequest>;

export const PositionCompetency = z.object({
  competencyId: Uuid,
  name: z.string(),
  type: CompetencyType,
  expectedLevel: z.number().int().min(1).max(5),
});
export type PositionCompetency = z.infer<typeof PositionCompetency>;

export const SetPositionCompetenciesRequest = z.object({
  items: z.array(z.object({ competencyId: Uuid, expectedLevel: z.number().int().min(1).max(5) })).max(30),
});
export type SetPositionCompetenciesRequest = z.infer<typeof SetPositionCompetenciesRequest>;

// --- Perfil comportamental ------------------------------------------------------
/**
 * Instrumento PRÓPRIO, inspirado nos quatro fatores popularizados pelo modelo DISC
 * (Dominância, Influência, Estabilidade, Conformidade). Afirmações originais, não copiadas
 * de questionários proprietários. Não é teste psicológico validado: serve para autoconhecimento
 * e conversa de desenvolvimento. Nunca deve ser critério de contratação, promoção ou desligamento.
 */
export const DISC_FACTORS = ["D", "I", "S", "C"] as const;
export type DiscFactor = (typeof DISC_FACTORS)[number];
export const DISC_LABELS: Record<DiscFactor, { name: string; summary: string }> = {
  D: { name: "Dominância", summary: "foco em resultado, decisão rápida e desafio" },
  I: { name: "Influência", summary: "comunicação, entusiasmo e conexão com pessoas" },
  S: { name: "Estabilidade", summary: "constância, cooperação e escuta" },
  C: { name: "Conformidade", summary: "precisão, método e qualidade" },
};
export const BEHAVIORAL_DISCLAIMER =
  "Perfil de autoconhecimento inspirado nos fatores DISC, com instrumento próprio. Não é avaliação psicológica, não mede competência e nunca deve ser usado, sozinho ou junto de outros critérios, para contratar, promover ou desligar alguém.";

export const BEHAVIORAL_QUESTIONS: { id: string; factor: DiscFactor; text: string }[] = [
  {
    id: "q01",
    factor: "D",
    text: "Quando surge um problema, prefiro decidir logo a esperar mais informações.",
  },
  { id: "q02", factor: "D", text: "Metas desafiadoras me motivam mais do que metas confortáveis." },
  { id: "q03", factor: "D", text: "Fico à vontade para assumir o comando quando o grupo está sem direção." },
  { id: "q04", factor: "D", text: "Digo o que penso de forma direta, mesmo em conversas difíceis." },
  { id: "q05", factor: "D", text: "Gosto de ver o resultado do meu trabalho no curto prazo." },
  { id: "q06", factor: "D", text: "Competição saudável me faz render mais." },
  {
    id: "q07",
    factor: "I",
    text: "Tenho facilidade para puxar conversa com pessoas que acabei de conhecer.",
  },
  { id: "q08", factor: "I", text: "Gosto de apresentar ideias e convencer pessoas sobre elas." },
  { id: "q09", factor: "I", text: "Trabalho melhor em ambientes com troca constante entre as pessoas." },
  { id: "q10", factor: "I", text: "Costumo animar o time quando o clima está pesado." },
  { id: "q11", factor: "I", text: "Prefiro falar sobre um assunto a escrever longos textos sobre ele." },
  { id: "q12", factor: "I", text: "Reconhecimento público me motiva." },
  { id: "q13", factor: "S", text: "Prefiro rotinas previsíveis a mudanças frequentes de prioridade." },
  { id: "q14", factor: "S", text: "Escuto com calma antes de dar a minha opinião." },
  { id: "q15", factor: "S", text: "Ajudo colegas mesmo quando não é minha responsabilidade direta." },
  { id: "q16", factor: "S", text: "Mantenho a calma quando o ambiente fica tenso." },
  { id: "q17", factor: "S", text: "Valorizo relações de trabalho duradouras e de confiança." },
  { id: "q18", factor: "S", text: "Termino o que começo antes de partir para outra frente." },
  { id: "q19", factor: "C", text: "Confiro os detalhes antes de considerar um trabalho pronto." },
  { id: "q20", factor: "C", text: "Prefiro seguir um processo claro a improvisar." },
  { id: "q21", factor: "C", text: "Busco dados e evidências antes de tomar uma decisão importante." },
  { id: "q22", factor: "C", text: "Erros de qualidade me incomodam mais do que atrasos pequenos." },
  { id: "q23", factor: "C", text: "Gosto de entender as regras e o porquê delas." },
  { id: "q24", factor: "C", text: "Organizo minhas tarefas com método e registro o que faço." },
];

export const BehavioralAnswers = z
  .record(z.string(), z.number().int().min(1).max(5))
  .refine((a) => BEHAVIORAL_QUESTIONS.every((q) => a[q.id] !== undefined), "Responda todas as afirmações");
export type BehavioralAnswers = z.infer<typeof BehavioralAnswers>;

/** Percentual de cada fator (soma 100) e predominância (empate → mais de uma letra). */
export function scoreBehavioral(answers: Record<string, number>) {
  const sum: Record<DiscFactor, number> = { D: 0, I: 0, S: 0, C: 0 };
  for (const q of BEHAVIORAL_QUESTIONS) sum[q.factor] += answers[q.id] ?? 0;
  const total = DISC_FACTORS.reduce((a, f) => a + sum[f], 0) || 1;
  const pct = Object.fromEntries(DISC_FACTORS.map((f) => [f, Math.round((sum[f] / total) * 100)])) as Record<
    DiscFactor,
    number
  >;
  return { ...pct, predominant: predominantOf(pct) };
}

export function predominantOf(p: Record<DiscFactor, number>): string {
  const max = Math.max(...DISC_FACTORS.map((f) => p[f]));
  return DISC_FACTORS.filter((f) => p[f] === max).join("");
}

export const BehavioralProfile = z.object({
  id: Uuid,
  employeeId: Uuid,
  employeeName: z.string(),
  source: z.enum(["questionnaire", "imported"]),
  d: z.number().int(),
  i: z.number().int(),
  s: z.number().int(),
  c: z.number().int(),
  predominant: z.string(),
  sharedWithManager: z.boolean(),
  assessedAt: z.string(),
});
export type BehavioralProfile = z.infer<typeof BehavioralProfile>;

export const BehavioralTeam = z.object({
  /** Perfis que quem consulta pode ver (a própria pessoa, compartilhados com o gestor, ou RH). */
  profiles: z.array(BehavioralProfile),
  /** Pessoas do escopo sem perfil visível (não respondeu ou não compartilhou). */
  notVisible: z.number().int(),
});
export type BehavioralTeam = z.infer<typeof BehavioralTeam>;

// --- PDI --------------------------------------------------------------------------
export const PLAN_STATUSES = ["active", "completed", "cancelled"] as const;
export const PlanStatus = z.enum(PLAN_STATUSES);
export type PlanStatus = z.infer<typeof PlanStatus>;
export const PLAN_STATUS_LABELS: Record<PlanStatus, string> = {
  active: "Em andamento",
  completed: "Concluído",
  cancelled: "Cancelado",
};

export const ACTION_STATUSES = ["not_started", "in_progress", "done", "cancelled"] as const;
export const ActionStatus = z.enum(ACTION_STATUSES);
export type ActionStatus = z.infer<typeof ActionStatus>;
export const ACTION_STATUS_LABELS: Record<ActionStatus, string> = {
  not_started: "Não iniciada",
  in_progress: "Em andamento",
  done: "Concluída",
  cancelled: "Cancelada",
};

export const DevelopmentAction = z.object({
  id: Uuid,
  competencyId: Uuid.nullable(),
  competencyName: z.string().nullable(),
  objective: z.string(),
  action: z.string(),
  responsible: z.string().nullable(),
  successIndicator: z.string().nullable(),
  dueDate: z.string().nullable(),
  status: ActionStatus,
  progressPct: z.number().int(),
  task: z
    .object({ id: Uuid, title: z.string(), status: z.enum(["pending", "in_progress", "done", "cancelled"]) })
    .nullable(),
});
export type DevelopmentAction = z.infer<typeof DevelopmentAction>;

export const DevelopmentPlan = z.object({
  id: Uuid,
  employeeId: Uuid,
  employeeName: z.string(),
  departmentName: z.string().nullable(),
  title: z.string(),
  status: PlanStatus,
  progressPct: z.number().int(),
  actions: z.array(DevelopmentAction),
  /** Quem consulta pode editar o plano (RH ou gestor da cadeia). */
  canManage: z.boolean(),
  createdAt: z.string(),
});
export type DevelopmentPlan = z.infer<typeof DevelopmentPlan>;

export const CreatePlanRequest = z.object({
  employeeId: Uuid,
  title: z.string().trim().min(1).max(160),
});
export const UpdatePlanRequest = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  status: PlanStatus.optional(),
});

const ActionFields = {
  competencyId: Uuid.nullable().optional(),
  objective: z.string().trim().min(1).max(500),
  action: z.string().trim().min(1).max(1000),
  responsible: z.string().trim().max(120).nullable().optional(),
  successIndicator: z.string().trim().max(500).nullable().optional(),
  dueDate: z.iso.date().nullable().optional(),
};
export const CreateActionRequest = z.object({
  ...ActionFields,
  /** Cria a tarefa correspondente no módulo de tarefas, atribuída ao usuário do colaborador. */
  createTask: z.boolean().default(true),
});
export type CreateActionRequest = z.infer<typeof CreateActionRequest>;
export const UpdateActionRequest = z
  .object({
    ...ActionFields,
    status: ActionStatus,
    progressPct: z.number().int().min(0).max(100),
  })
  .partial();
export type UpdateActionRequest = z.infer<typeof UpdateActionRequest>;

// --- Feedbacks ----------------------------------------------------------------------
export const FEEDBACK_TYPES = ["recognition", "constructive", "positive"] as const;
export const FeedbackType = z.enum(FEEDBACK_TYPES);
export type FeedbackType = z.infer<typeof FeedbackType>;
export const FEEDBACK_TYPE_LABELS: Record<FeedbackType, string> = {
  recognition: "Reconhecimento",
  constructive: "Construtivo",
  positive: "Positivo",
};
export const FEEDBACK_ROLES = ["manager", "peer", "hr", "other"] as const;
export const FeedbackRole = z.enum(FEEDBACK_ROLES);
export type FeedbackRole = z.infer<typeof FeedbackRole>;
export const FEEDBACK_ROLE_LABELS: Record<FeedbackRole, string> = {
  manager: "Gestor",
  peer: "Par",
  hr: "RH",
  other: "Outro",
};

export const Feedback = z.object({
  id: Uuid,
  employeeId: Uuid,
  employeeName: z.string(),
  authorName: z.string().nullable(),
  authorRole: FeedbackRole,
  type: FeedbackType,
  competencyName: z.string().nullable(),
  competencyId: Uuid.nullable(),
  content: z.string(),
  agreedAction: z.string().nullable(),
  status: z.enum(["draft", "shared"]),
  givenAt: z.string(),
  sharedAt: z.string().nullable(),
  /** Quem consulta escreveu o feedback (pode editar/compartilhar o rascunho). */
  mine: z.boolean(),
});
export type Feedback = z.infer<typeof Feedback>;

export const CreateFeedbackRequest = z.object({
  employeeId: Uuid,
  type: FeedbackType,
  competencyId: Uuid.nullable().optional(),
  content: z.string().trim().min(1).max(3000),
  agreedAction: z.string().trim().max(1000).nullable().optional(),
});
export type CreateFeedbackRequest = z.infer<typeof CreateFeedbackRequest>;
export const UpdateFeedbackRequest = CreateFeedbackRequest.omit({ employeeId: true }).partial();

// --- Treinamentos --------------------------------------------------------------------
export const ENROLLMENT_STATUSES = ["enrolled", "in_progress", "completed", "cancelled"] as const;
export const EnrollmentStatus = z.enum(ENROLLMENT_STATUSES);
export type EnrollmentStatus = z.infer<typeof EnrollmentStatus>;
export const ENROLLMENT_STATUS_LABELS: Record<EnrollmentStatus, string> = {
  enrolled: "Inscrito",
  in_progress: "Em andamento",
  completed: "Concluído",
  cancelled: "Cancelado",
};

export const Training = z.object({
  id: Uuid,
  title: z.string(),
  category: z.string().nullable(),
  competencyId: Uuid.nullable(),
  competencyName: z.string().nullable(),
  format: z.string().nullable(),
  hours: z.number().nullable(),
  audience: z.string().nullable(),
  status: z.enum(["available", "archived"]),
  /** Inscrições no escopo de quem consulta. */
  enrolled: z.number().int(),
  completed: z.number().int(),
});
export type Training = z.infer<typeof Training>;

export const UpsertTrainingRequest = z.object({
  title: z.string().trim().min(1).max(160),
  category: z.string().trim().max(60).nullable().optional(),
  competencyId: Uuid.nullable().optional(),
  format: z.string().trim().max(60).nullable().optional(),
  hours: z.number().positive().max(9999).nullable().optional(),
  audience: z.string().trim().max(120).nullable().optional(),
  status: z.enum(["available", "archived"]).optional(),
});
export type UpsertTrainingRequest = z.infer<typeof UpsertTrainingRequest>;

export const Enrollment = z.object({
  id: Uuid,
  trainingId: Uuid,
  trainingTitle: z.string(),
  employeeId: Uuid,
  employeeName: z.string(),
  status: EnrollmentStatus,
  completedAt: z.string().nullable(),
  hours: z.number().nullable(),
  canManage: z.boolean(),
});
export type Enrollment = z.infer<typeof Enrollment>;

export const EnrollRequest = z.object({ employeeIds: z.array(Uuid).min(1).max(200) });
export const UpdateEnrollmentRequest = z.object({
  status: EnrollmentStatus,
  completedAt: z.iso.date().nullable().optional(),
});

// --- Resumo de desenvolvimento na ficha -------------------------------------------------
export const EmployeeDevelopment = z.object({
  expectedCompetencies: z.array(PositionCompetency),
  /** null = sem permissão de ver o perfil (não respondeu, não compartilhou ou não é RH). */
  behavioral: BehavioralProfile.nullable(),
  behavioralState: z.enum(["visible", "not_answered", "not_shared"]),
  plans: z.array(DevelopmentPlan),
  feedbacks: z.array(Feedback),
  enrollments: z.array(Enrollment),
});
export type EmployeeDevelopment = z.infer<typeof EmployeeDevelopment>;
