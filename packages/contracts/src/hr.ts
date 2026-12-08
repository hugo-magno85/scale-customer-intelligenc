import { z } from "zod";
import { Uuid } from "./common.js";

/**
 * RH | Gestão de Pessoas — Etapa 1 (fundação): departamentos, cargos, colaboradores e histórico.
 *  - O colaborador se relaciona a um usuário já existente do tenant (não duplica usuário).
 *  - Escopo: `hr.employees.read` vê todos; `hr.access` vê a própria ficha e a equipe
 *    (subordinados diretos e indiretos pela cadeia de gestores).
 *  - Nenhum indicador é estimado: tudo vem de registros do próprio tenant.
 */

export const EMPLOYEE_STATUSES = ["active", "on_leave", "terminated"] as const;
export const EmployeeStatus = z.enum(EMPLOYEE_STATUSES);
export type EmployeeStatus = z.infer<typeof EmployeeStatus>;
export const EMPLOYEE_STATUS_LABELS: Record<EmployeeStatus, string> = {
  active: "Ativo",
  on_leave: "Afastado",
  terminated: "Desligado",
};

export const EMPLOYMENT_TYPES = ["clt", "pj", "intern", "temporary", "other"] as const;
export const EmploymentType = z.enum(EMPLOYMENT_TYPES);
export type EmploymentType = z.infer<typeof EmploymentType>;
export const EMPLOYMENT_TYPE_LABELS: Record<EmploymentType, string> = {
  clt: "CLT",
  pj: "PJ",
  intern: "Estágio",
  temporary: "Temporário",
  other: "Outro",
};

export const WORK_MODES = ["onsite", "hybrid", "remote"] as const;
export const WorkMode = z.enum(WORK_MODES);
export type WorkMode = z.infer<typeof WorkMode>;
export const WORK_MODE_LABELS: Record<WorkMode, string> = {
  onsite: "Presencial",
  hybrid: "Híbrido",
  remote: "Remoto",
};

const DateOnly = z.iso.date();
const optText = (max: number) => z.string().trim().max(max).nullable().optional();

// --- Departamentos ---------------------------------------------------------
export const Department = z.object({
  id: Uuid,
  name: z.string(),
  description: z.string().nullable(),
  parentId: Uuid.nullable(),
  archived: z.boolean(),
  activeEmployees: z.number().int(),
});
export type Department = z.infer<typeof Department>;

export const UpsertDepartmentRequest = z.object({
  name: z.string().trim().min(1).max(120),
  description: optText(1000),
  parentId: Uuid.nullable().optional(),
  archived: z.boolean().optional(),
});
export type UpsertDepartmentRequest = z.infer<typeof UpsertDepartmentRequest>;

// --- Cargos ----------------------------------------------------------------
export const Position = z.object({
  id: Uuid,
  title: z.string(),
  departmentId: Uuid.nullable(),
  departmentName: z.string().nullable(),
  level: z.string().nullable(),
  description: z.string().nullable(),
  responsibilities: z.string().nullable(),
  archived: z.boolean(),
  activeEmployees: z.number().int(),
});
export type Position = z.infer<typeof Position>;

export const UpsertPositionRequest = z.object({
  title: z.string().trim().min(1).max(120),
  departmentId: Uuid.nullable().optional(),
  level: optText(60),
  description: optText(2000),
  responsibilities: optText(4000),
  archived: z.boolean().optional(),
});
export type UpsertPositionRequest = z.infer<typeof UpsertPositionRequest>;

// --- Colaboradores ---------------------------------------------------------
export const Employee = z.object({
  id: Uuid,
  userId: Uuid.nullable(),
  userName: z.string().nullable(),
  fullName: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  departmentId: Uuid.nullable(),
  departmentName: z.string().nullable(),
  positionId: Uuid.nullable(),
  positionTitle: z.string().nullable(),
  managerId: Uuid.nullable(),
  managerName: z.string().nullable(),
  hiredAt: z.string().nullable(),
  status: EmployeeStatus,
  employmentType: EmploymentType.nullable(),
  workMode: WorkMode.nullable(),
  terminatedAt: z.string().nullable(),
  directReports: z.number().int(),
  /** Como quem consulta enxerga este registro: a própria ficha, da equipe, ou acesso total de RH. */
  relation: z.enum(["self", "team", "hr"]),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Employee = z.infer<typeof Employee>;

const EmployeeFields = {
  userId: Uuid.nullable().optional(),
  fullName: z.string().trim().min(1).max(160),
  email: z.email().max(254).nullable().optional(),
  phone: optText(40),
  departmentId: Uuid.nullable().optional(),
  positionId: Uuid.nullable().optional(),
  managerId: Uuid.nullable().optional(),
  hiredAt: DateOnly.nullable().optional(),
  status: EmployeeStatus.optional(),
  employmentType: EmploymentType.nullable().optional(),
  workMode: WorkMode.nullable().optional(),
  terminatedAt: DateOnly.nullable().optional(),
};

export const CreateEmployeeRequest = z.object(EmployeeFields);
export type CreateEmployeeRequest = z.infer<typeof CreateEmployeeRequest>;

export const UpdateEmployeeRequest = z.object(EmployeeFields).partial();
export type UpdateEmployeeRequest = z.infer<typeof UpdateEmployeeRequest>;

export const EmployeeListQuery = z.object({
  q: z.string().trim().max(120).optional(),
  departmentId: Uuid.optional(),
  positionId: Uuid.optional(),
  managerId: Uuid.optional(),
  status: EmployeeStatus.optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
  offset: z.coerce.number().int().min(0).default(0),
});
export type EmployeeListQuery = z.infer<typeof EmployeeListQuery>;

export const EmployeeList = z.object({ items: z.array(Employee), total: z.number().int() });
export type EmployeeList = z.infer<typeof EmployeeList>;

export const EMPLOYEE_EVENT_TYPES = [
  "created",
  "department_changed",
  "position_changed",
  "manager_changed",
  "status_changed",
  "user_linked",
  "user_unlinked",
] as const;
export const EmployeeEventType = z.enum(EMPLOYEE_EVENT_TYPES);
export type EmployeeEventType = z.infer<typeof EmployeeEventType>;
export const EMPLOYEE_EVENT_LABELS: Record<EmployeeEventType, string> = {
  created: "Cadastro no RH",
  department_changed: "Mudança de departamento",
  position_changed: "Mudança de cargo",
  manager_changed: "Mudança de gestor",
  status_changed: "Mudança de situação",
  user_linked: "Vinculado a usuário",
  user_unlinked: "Desvinculado de usuário",
};

export const EmployeeEvent = z.object({
  id: Uuid,
  type: EmployeeEventType,
  /** Antes e depois, já com nomes legíveis (ex.: { from: "Vendas", to: "CS" }). */
  details: z.record(z.string(), z.unknown()),
  effectiveDate: z.string(),
  createdByName: z.string().nullable(),
  createdAt: z.string(),
});
export type EmployeeEvent = z.infer<typeof EmployeeEvent>;

/** Tarefa existente do SCI (action_tasks) atribuída ao usuário vinculado. Não é duplicada no RH. */
export const EmployeeTask = z.object({
  id: Uuid,
  title: z.string(),
  status: z.enum(["pending", "in_progress", "done", "cancelled"]),
  priority: z.enum(["high", "medium", "low"]),
  dueDate: z.string().nullable(),
  customerName: z.string().nullable(),
  completedAt: z.string().nullable(),
});
export type EmployeeTask = z.infer<typeof EmployeeTask>;

export const EmployeeTimeline = z.object({
  events: z.array(EmployeeEvent),
  /** null quando quem consulta não tem permissão de ver tarefas, ou o colaborador não tem usuário. */
  tasks: z
    .object({
      open: z.number().int(),
      overdue: z.number().int(),
      doneLast30d: z.number().int(),
      items: z.array(EmployeeTask),
    })
    .nullable(),
});
export type EmployeeTimeline = z.infer<typeof EmployeeTimeline>;

/** Usuário do tenant que ainda não tem ficha no RH (para vincular sem duplicar). */
export const LinkableUser = z.object({ userId: Uuid, name: z.string(), email: z.string() });
export type LinkableUser = z.infer<typeof LinkableUser>;

export const HrMe = z.object({
  employee: Employee.nullable(),
  teamSize: z.number().int(),
  scope: z.enum(["all", "team", "self"]),
});
export type HrMe = z.infer<typeof HrMe>;

// --- Dashboard RH ------------------------------------------------------------
export const HrDashboard = z.object({
  scope: z.enum(["all", "team", "self"]),
  headcount: z.number().int(),
  onLeave: z.number().int(),
  hiresLast90d: z.number().int(),
  terminationsLast12m: z.number().int(),
  /** Desligamentos em 12 meses ÷ média do quadro (início e fim do período). null sem base. */
  turnover12m: z.number().nullable(),
  /** Tempo médio de casa dos ativos com data de admissão, em meses. null sem dados. */
  avgTenureMonths: z.number().nullable(),
  withoutManager: z.number().int(),
  withoutUser: z.number().int(),
  withoutPosition: z.number().int(),
  byDepartment: z.array(z.object({ id: Uuid.nullable(), name: z.string(), count: z.number().int() })),
  byEmploymentType: z.array(z.object({ type: EmploymentType.nullable(), count: z.number().int() })),
  tenureBuckets: z.array(z.object({ label: z.string(), count: z.number().int() })),
});
export type HrDashboard = z.infer<typeof HrDashboard>;
