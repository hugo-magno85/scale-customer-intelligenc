import {
  BehavioralAnswers,
  BehavioralProfile,
  BehavioralTeam,
  Competency,
  CreateActionRequest,
  CreateFeedbackRequest,
  CreatePlanRequest,
  DevelopmentPlan,
  EmployeeDevelopment,
  Enrollment,
  EnrollRequest,
  Feedback,
  PositionCompetency,
  scoreBehavioral,
  SetPositionCompetenciesRequest,
  Training,
  UpdateActionRequest,
  UpdateEnrollmentRequest,
  UpdateFeedbackRequest,
  UpdatePlanRequest,
  UpsertCompetencyRequest,
  UpsertTrainingRequest,
  type ActionStatus,
  type Employee,
} from "@sci/contracts";
import { sql, type SQL, type Tx } from "@sci/db";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { badRequest, forbidden, notFound } from "../lib/errors.js";
import { requirePermission, tenantTx } from "../plugins/context.js";
import { getVisible, iso, mapWriteError, uid, visCte } from "./hr.js";

/**
 * RH — Etapa 2: competências, perfil comportamental, PDI, feedbacks e treinamentos.
 * Mesmas regras de escopo da ficha (visCte/getVisible). Quem desenvolve alguém:
 * o gestor da cadeia ("team") ou o RH com hr.employees.manage.
 */

const Id = z.object({ id: z.uuid() });
const can = (req: FastifyRequest, p: string) => req.tenant!.permissions.has(p as never);
const canDevelop = (req: FastifyRequest, e: Employee) =>
  e.relation === "team" || (e.relation === "hr" && can(req, "hr.employees.manage"));

async function selfEmployee(tx: Tx, req: FastifyRequest) {
  const r = await tx.execute<{ id: string; full_name: string; user_id: string }>(
    sql`SELECT id, full_name, user_id FROM hr_employees WHERE user_id = ${uid(req)}`,
  );
  return r.rows[0] ?? null;
}

async function ensureCompetency(tx: Tx, id: string | null | undefined) {
  if (!id) return;
  const r = await tx.execute(sql`SELECT 1 FROM hr_competencies WHERE id = ${id}`);
  if (!r.rows.length) throw badRequest("Competência inválida para esta empresa");
}

// =============================================================================
// Perfil comportamental
// =============================================================================

type ProfileRow = {
  id: string;
  employee_id: string;
  employee_name: string;
  source: "questionnaire" | "imported";
  d_pct: number;
  i_pct: number;
  s_pct: number;
  c_pct: number;
  predominant: string;
  shared_with_manager: boolean;
  assessed_at: string;
};
const toProfile = (r: ProfileRow): BehavioralProfile => ({
  id: r.id,
  employeeId: r.employee_id,
  employeeName: r.employee_name,
  source: r.source,
  d: r.d_pct,
  i: r.i_pct,
  s: r.s_pct,
  c: r.c_pct,
  predominant: r.predominant,
  sharedWithManager: r.shared_with_manager,
  assessedAt: r.assessed_at,
});

/** CTE `lp`: o perfil mais recente de cada colaborador. */
const latestProfiles = sql`lp AS (
  SELECT DISTINCT ON (b.employee_id) b.id, b.employee_id, b.source, b.d_pct, b.i_pct, b.s_pct, b.c_pct,
    b.predominant, b.shared_with_manager, b.assessed_at::text AS assessed_at
  FROM hr_behavioral_profiles b
  ORDER BY b.employee_id, b.assessed_at DESC, b.created_at DESC)`;

/** Regra de leitura: a própria pessoa; RH com hr.behavioral.read; gestor só se compartilhado. */
const profileVisible = (req: FastifyRequest) =>
  can(req, "hr.behavioral.read") ? sql`true` : sql`(e.user_id = ${uid(req)} OR lp.shared_with_manager)`;

async function visibleProfile(tx: Tx, req: FastifyRequest, employeeId: string) {
  const r = await tx.execute<
    ProfileRow & { visible: boolean }
  >(sql`WITH RECURSIVE ${visCte(req)}, ${latestProfiles}
    SELECT lp.*, e.full_name AS employee_name, ${profileVisible(req)} AS visible
    FROM lp JOIN hr_employees e ON e.id = lp.employee_id JOIN vis ON vis.id = e.id
    WHERE e.id = ${employeeId}`);
  const row = r.rows[0];
  if (!row) return { state: "not_answered" as const, profile: null };
  if (!row.visible) return { state: "not_shared" as const, profile: null };
  return { state: "visible" as const, profile: toProfile(row) };
}

// =============================================================================
// PDI
// =============================================================================

const TASK_OF_ACTION: Record<ActionStatus, "pending" | "in_progress" | "done" | "cancelled"> = {
  not_started: "pending",
  in_progress: "in_progress",
  done: "done",
  cancelled: "cancelled",
};

async function loadPlans(tx: Tx, req: FastifyRequest, where: SQL): Promise<DevelopmentPlan[]> {
  const plans = await tx.execute<{
    id: string;
    employee_id: string;
    employee_name: string;
    department_name: string | null;
    title: string;
    status: DevelopmentPlan["status"];
    created_at: string | Date;
  }>(sql`WITH RECURSIVE ${visCte(req)}
    SELECT p.id, p.employee_id, e.full_name AS employee_name, d.name AS department_name, p.title, p.status, p.created_at
    FROM hr_development_plans p
    JOIN hr_employees e ON e.id = p.employee_id JOIN vis ON vis.id = e.id
    LEFT JOIN hr_departments d ON d.id = e.department_id
    WHERE ${where}
    ORDER BY p.status <> 'active', lower(e.full_name), p.created_at DESC
    LIMIT 500`);
  if (!plans.rows.length) return [];
  const ids = plans.rows.map((p) => p.id);
  const actions = await tx.execute<{
    id: string;
    plan_id: string;
    competency_id: string | null;
    competency_name: string | null;
    objective: string;
    action: string;
    responsible: string | null;
    success_indicator: string | null;
    due_date: string | null;
    status: ActionStatus;
    progress_pct: number;
    task_id: string | null;
    task_title: string | null;
    task_status: "pending" | "in_progress" | "done" | "cancelled" | null;
  }>(sql`SELECT a.id, a.plan_id, a.competency_id, c.name AS competency_name, a.objective, a.action, a.responsible,
      a.success_indicator, a.due_date::text AS due_date, a.status, a.progress_pct, a.task_id,
      t.title AS task_title, t.status AS task_status
    FROM hr_development_actions a
    LEFT JOIN hr_competencies c ON c.id = a.competency_id
    LEFT JOIN action_tasks t ON t.id = a.task_id
    WHERE a.plan_id IN (${sql.join(
      ids.map((i) => sql`${i}::uuid`),
      sql`, `,
    )})
    ORDER BY a.due_date NULLS LAST, a.created_at`);
  const out: DevelopmentPlan[] = [];
  for (const p of plans.rows) {
    const emp = await getVisible(tx, req, p.employee_id);
    const acts = actions.rows.filter((a) => a.plan_id === p.id);
    const live = acts.filter((a) => a.status !== "cancelled");
    out.push({
      id: p.id,
      employeeId: p.employee_id,
      employeeName: p.employee_name,
      departmentName: p.department_name,
      title: p.title,
      status: p.status,
      progressPct: live.length ? Math.round(live.reduce((s, a) => s + a.progress_pct, 0) / live.length) : 0,
      canManage: canDevelop(req, emp),
      createdAt: iso(p.created_at),
      actions: acts.map((a) => ({
        id: a.id,
        competencyId: a.competency_id,
        competencyName: a.competency_name,
        objective: a.objective,
        action: a.action,
        responsible: a.responsible,
        successIndicator: a.success_indicator,
        dueDate: a.due_date,
        status: a.status,
        progressPct: a.progress_pct,
        task:
          a.task_id && a.task_title && a.task_status
            ? { id: a.task_id, title: a.task_title, status: a.task_status }
            : null,
      })),
    });
  }
  return out;
}

async function planForWrite(tx: Tx, req: FastifyRequest, planId: string) {
  const r = await tx.execute<{ employee_id: string }>(
    sql`SELECT employee_id FROM hr_development_plans WHERE id = ${planId}`,
  );
  if (!r.rows[0]) throw notFound("PDI");
  const emp = await getVisible(tx, req, r.rows[0].employee_id); // 404 fora do escopo
  return emp;
}

// =============================================================================
// Feedbacks
// =============================================================================

type FeedbackRow = {
  id: string;
  employee_id: string;
  employee_name: string;
  author_user_id: string | null;
  author_name: string | null;
  author_role: Feedback["authorRole"];
  type: Feedback["type"];
  competency_id: string | null;
  competency_name: string | null;
  content: string;
  agreed_action: string | null;
  status: "draft" | "shared";
  given_at: string;
  shared_at: string | Date | null;
};
const feedbackSelect = (req: FastifyRequest) => sql`WITH RECURSIVE ${visCte(req)}
  SELECT f.id, f.employee_id, e.full_name AS employee_name, f.author_user_id, u.name AS author_name, f.author_role,
    f.type, f.competency_id, c.name AS competency_name, f.content, f.agreed_action, f.status,
    f.given_at::text AS given_at, f.shared_at
  FROM hr_feedbacks f
  JOIN hr_employees e ON e.id = f.employee_id
  LEFT JOIN users u ON u.id = f.author_user_id
  LEFT JOIN hr_competencies c ON c.id = f.competency_id
  -- Compartilhados: no escopo de quem consulta. Rascunhos: só o autor.
  WHERE ((f.status = 'shared' AND EXISTS (SELECT 1 FROM vis WHERE vis.id = e.id))
     OR f.author_user_id = ${uid(req)})`;
const toFeedback = (req: FastifyRequest, r: FeedbackRow): Feedback => ({
  id: r.id,
  employeeId: r.employee_id,
  employeeName: r.employee_name,
  authorName: r.author_name,
  authorRole: r.author_role,
  type: r.type,
  competencyId: r.competency_id,
  competencyName: r.competency_name,
  content: r.content,
  agreedAction: r.agreed_action,
  status: r.status,
  givenAt: r.given_at,
  sharedAt: r.shared_at ? iso(r.shared_at) : null,
  mine: r.author_user_id === uid(req),
});

async function myDraft(tx: Tx, req: FastifyRequest, id: string) {
  const r = await tx.execute<FeedbackRow>(sql`${feedbackSelect(req)} AND f.id = ${id}`);
  const f = r.rows[0];
  if (!f) throw notFound("Feedback");
  if (f.author_user_id !== uid(req)) throw forbidden("Só quem escreveu pode alterar este feedback");
  if (f.status !== "draft") throw badRequest("Feedback já compartilhado não pode ser alterado");
  return f;
}

// =============================================================================
// Treinamentos
// =============================================================================

type EnrollmentRow = {
  id: string;
  training_id: string;
  training_title: string;
  employee_id: string;
  employee_name: string;
  status: Enrollment["status"];
  completed_at: string | null;
  hours: string | number | null;
};
const enrollmentSelect = (req: FastifyRequest) => sql`WITH RECURSIVE ${visCte(req)}
  SELECT en.id, en.training_id, t.title AS training_title, en.employee_id, e.full_name AS employee_name,
    en.status, en.completed_at::text AS completed_at, t.hours
  FROM hr_training_enrollments en
  JOIN hr_trainings t ON t.id = en.training_id
  JOIN hr_employees e ON e.id = en.employee_id JOIN vis ON vis.id = e.id`;
async function toEnrollments(tx: Tx, req: FastifyRequest, rows: EnrollmentRow[]): Promise<Enrollment[]> {
  const out: Enrollment[] = [];
  const cache = new Map<string, Employee>();
  for (const r of rows) {
    const emp = cache.get(r.employee_id) ?? (await getVisible(tx, req, r.employee_id));
    cache.set(r.employee_id, emp);
    out.push({
      id: r.id,
      trainingId: r.training_id,
      trainingTitle: r.training_title,
      employeeId: r.employee_id,
      employeeName: r.employee_name,
      status: r.status,
      completedAt: r.completed_at,
      hours: r.hours === null ? null : Number(r.hours),
      canManage: canDevelop(req, emp),
    });
  }
  return out;
}

// =============================================================================
// Rotas
// =============================================================================

export async function hrDevelopmentRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const read = requirePermission("hr.access");
  const manage = requirePermission("hr.access", "hr.employees.read", "hr.employees.manage");

  // --- Competências ------------------------------------------------------------
  r.get(
    "/hr/competencies",
    { schema: { tags: ["hr"], response: { 200: z.array(Competency) } }, preHandler: read },
    async (req) =>
      tenantTx(req, async (tx) => {
        const rows = await tx.execute<{
          id: string;
          name: string;
          type: Competency["type"];
          description: string | null;
          positions: number;
        }>(sql`SELECT c.id, c.name, c.type, c.description,
            (SELECT count(*)::int FROM hr_position_competencies pc WHERE pc.competency_id = c.id) AS positions
          FROM hr_competencies c WHERE c.archived_at IS NULL ORDER BY c.type, lower(c.name)`);
        return rows.rows;
      }),
  );

  async function saveCompetency(
    req: FastifyRequest,
    id: string | null,
    b: z.infer<typeof UpsertCompetencyRequest>,
  ) {
    return tenantTx(req, async (tx) => {
      try {
        const res = id
          ? await tx.execute<{
              id: string;
            }>(sql`UPDATE hr_competencies SET name = ${b.name}, type = ${b.type},
              description = ${b.description ?? null} WHERE id = ${id} RETURNING id`)
          : await tx.execute<{
              id: string;
            }>(sql`INSERT INTO hr_competencies (tenant_id, name, type, description)
              VALUES (${req.tenant!.tenantId}, ${b.name}, ${b.type}, ${b.description ?? null}) RETURNING id`);
        if (!res.rows[0]) throw notFound("Competência");
        await audit(tx, req, {
          action: id ? "hr.competency.updated" : "hr.competency.created",
          entityType: "hr_competency",
          entityId: res.rows[0].id,
          metadata: { name: b.name },
        });
        return { id: res.rows[0].id };
      } catch (err) {
        mapWriteError(err);
      }
    });
  }
  r.post(
    "/hr/competencies",
    { schema: { tags: ["hr"], body: UpsertCompetencyRequest }, preHandler: manage },
    async (req, reply) => reply.status(201).send(await saveCompetency(req, null, req.body)),
  );
  r.put(
    "/hr/competencies/:id",
    { schema: { tags: ["hr"], params: Id, body: UpsertCompetencyRequest }, preHandler: manage },
    async (req) => saveCompetency(req, req.params.id, req.body),
  );

  const positionCompetencies = async (tx: Tx, positionId: string) =>
    (
      await tx.execute<{
        competency_id: string;
        name: string;
        type: PositionCompetency["type"];
        expected_level: number;
      }>(
        sql`SELECT pc.competency_id, c.name, c.type, pc.expected_level
          FROM hr_position_competencies pc JOIN hr_competencies c ON c.id = pc.competency_id
          WHERE pc.position_id = ${positionId} ORDER BY c.type, lower(c.name)`,
      )
    ).rows.map((x) => ({
      competencyId: x.competency_id,
      name: x.name,
      type: x.type,
      expectedLevel: x.expected_level,
    }));

  r.get(
    "/hr/positions/:id/competencies",
    {
      schema: { tags: ["hr"], params: Id, response: { 200: z.array(PositionCompetency) } },
      preHandler: read,
    },
    async (req) => tenantTx(req, (tx) => positionCompetencies(tx, req.params.id)),
  );
  r.put(
    "/hr/positions/:id/competencies",
    {
      schema: {
        tags: ["hr"],
        params: Id,
        body: SetPositionCompetenciesRequest,
        response: { 200: z.array(PositionCompetency) },
      },
      preHandler: manage,
    },
    async (req) =>
      tenantTx(req, async (tx) => {
        const pos = await tx.execute(sql`SELECT 1 FROM hr_positions WHERE id = ${req.params.id}`);
        if (!pos.rows.length) throw notFound("Cargo");
        const ids = new Set(req.body.items.map((i) => i.competencyId));
        if (ids.size !== req.body.items.length) throw badRequest("Competência repetida");
        await tx.execute(sql`DELETE FROM hr_position_competencies WHERE position_id = ${req.params.id}`);
        try {
          for (const i of req.body.items) {
            await tx.execute(sql`INSERT INTO hr_position_competencies (tenant_id, position_id, competency_id, expected_level)
              VALUES (${req.tenant!.tenantId}, ${req.params.id}, ${i.competencyId}, ${i.expectedLevel})`);
          }
        } catch (err) {
          mapWriteError(err);
        }
        await audit(tx, req, {
          action: "hr.position.competencies.updated",
          entityType: "hr_position",
          entityId: req.params.id,
          metadata: { count: req.body.items.length },
        });
        return positionCompetencies(tx, req.params.id);
      }),
  );

  // --- Perfil comportamental ------------------------------------------------------
  r.get(
    "/hr/behavioral/me",
    {
      schema: {
        tags: ["hr"],
        response: { 200: z.object({ hasRecord: z.boolean(), profile: BehavioralProfile.nullable() }) },
      },
      preHandler: read,
    },
    async (req) =>
      tenantTx(req, async (tx) => {
        const me = await selfEmployee(tx, req);
        if (!me) return { hasRecord: false, profile: null };
        const v = await visibleProfile(tx, req, me.id);
        return { hasRecord: true, profile: v.profile };
      }),
  );

  r.post(
    "/hr/behavioral/me",
    {
      schema: {
        tags: ["hr"],
        body: z.object({ answers: BehavioralAnswers, shareWithManager: z.boolean().default(false) }),
        response: { 201: BehavioralProfile },
      },
      preHandler: read,
    },
    async (req, reply) => {
      const p = await tenantTx(req, async (tx) => {
        const me = await selfEmployee(tx, req);
        if (!me) throw badRequest("Você ainda não tem ficha no RH; peça ao RH para cadastrá-la");
        const sc = scoreBehavioral(req.body.answers);
        const diff = 100 - (sc.D + sc.I + sc.S + sc.C);
        const ins = await tx.execute<{ id: string }>(sql`INSERT INTO hr_behavioral_profiles
            (tenant_id, employee_id, source, d_pct, i_pct, s_pct, c_pct, predominant, answers, shared_with_manager, created_by)
          VALUES (${req.tenant!.tenantId}, ${me.id}, 'questionnaire', ${sc.D + diff}, ${sc.I}, ${sc.S}, ${sc.C},
            ${sc.predominant}, ${JSON.stringify(req.body.answers)}::jsonb, ${req.body.shareWithManager}, ${uid(req)})
          RETURNING id`);
        // Compartilhamento é uma escolha da pessoa e vale para todo o histórico dela.
        await tx.execute(sql`UPDATE hr_behavioral_profiles SET shared_with_manager = ${req.body.shareWithManager}
          WHERE employee_id = ${me.id}`);
        await audit(tx, req, {
          action: "hr.behavioral.answered",
          entityType: "hr_employee",
          entityId: me.id,
          metadata: { profileId: ins.rows[0]!.id, shared: req.body.shareWithManager },
        });
        return (await visibleProfile(tx, req, me.id)).profile!;
      });
      return reply.status(201).send(p);
    },
  );

  r.put(
    "/hr/behavioral/me/share",
    { schema: { tags: ["hr"], body: z.object({ shared: z.boolean() }) }, preHandler: read },
    async (req) =>
      tenantTx(req, async (tx) => {
        const me = await selfEmployee(tx, req);
        if (!me) throw badRequest("Você ainda não tem ficha no RH");
        const u =
          await tx.execute(sql`UPDATE hr_behavioral_profiles SET shared_with_manager = ${req.body.shared}
          WHERE employee_id = ${me.id} RETURNING id`);
        if (!u.rows.length) throw badRequest("Responda o questionário antes de compartilhar");
        await audit(tx, req, {
          action: "hr.behavioral.share_changed",
          entityType: "hr_employee",
          entityId: me.id,
          metadata: { shared: req.body.shared },
        });
        return { shared: req.body.shared };
      }),
  );

  r.get(
    "/hr/behavioral/team",
    { schema: { tags: ["hr"], response: { 200: BehavioralTeam } }, preHandler: read },
    async (req) =>
      tenantTx(req, async (tx) => {
        const rows = await tx.execute<
          ProfileRow & { visible: boolean | null }
        >(sql`WITH RECURSIVE ${visCte(req)}, ${latestProfiles}
          SELECT lp.*, e.full_name AS employee_name, CASE WHEN lp.id IS NULL THEN NULL ELSE ${profileVisible(req)} END AS visible
          FROM hr_employees e JOIN vis ON vis.id = e.id LEFT JOIN lp ON lp.employee_id = e.id
          WHERE e.status <> 'terminated'
          ORDER BY lower(e.full_name)`);
        const visible = rows.rows.filter((x) => x.visible);
        // Perfis existentes mas não compartilhados com quem consulta (nunca expõe os percentuais).
        const notVisible = rows.rows.filter((x) => x.visible === false).length;
        const othersSeen = visible.filter((x) => x.employee_id !== null).length;
        // Leitura de dado comportamental de outras pessoas fica registrada (LGPD).
        if (othersSeen > 0) {
          await audit(tx, req, {
            action: "hr.behavioral.team_viewed",
            entityType: "hr_behavioral",
            metadata: { profiles: othersSeen },
          });
        }
        return { profiles: visible.map(toProfile), notVisible };
      }),
  );

  // --- PDI -------------------------------------------------------------------------
  r.get(
    "/hr/development-plans",
    {
      schema: {
        tags: ["hr"],
        querystring: z.object({
          employeeId: z.uuid().optional(),
          status: z.enum(["active", "completed", "cancelled"]).optional(),
        }),
        response: { 200: z.array(DevelopmentPlan) },
      },
      preHandler: read,
    },
    async (req) =>
      tenantTx(req, (tx) => {
        const w: SQL[] = [sql`true`];
        if (req.query.employeeId) w.push(sql`p.employee_id = ${req.query.employeeId}`);
        if (req.query.status) w.push(sql`p.status = ${req.query.status}`);
        return loadPlans(tx, req, sql.join(w, sql` AND `));
      }),
  );

  r.post(
    "/hr/development-plans",
    {
      schema: { tags: ["hr"], body: CreatePlanRequest, response: { 201: DevelopmentPlan } },
      preHandler: read,
    },
    async (req, reply) => {
      const plan = await tenantTx(req, async (tx) => {
        const emp = await getVisible(tx, req, req.body.employeeId);
        if (!canDevelop(req, emp)) throw forbidden("Só o gestor ou o RH podem criar o PDI desta pessoa");
        const ins = await tx.execute<{
          id: string;
        }>(sql`INSERT INTO hr_development_plans (tenant_id, employee_id, title, created_by)
          VALUES (${req.tenant!.tenantId}, ${emp.id}, ${req.body.title}, ${uid(req)}) RETURNING id`);
        const id = ins.rows[0]!.id;
        await audit(tx, req, {
          action: "hr.pdi.created",
          entityType: "hr_development_plan",
          entityId: id,
          metadata: { employeeId: emp.id },
        });
        return (await loadPlans(tx, req, sql`p.id = ${id}`))[0]!;
      });
      return reply.status(201).send(plan);
    },
  );

  r.patch(
    "/hr/development-plans/:id",
    {
      schema: { tags: ["hr"], params: Id, body: UpdatePlanRequest, response: { 200: DevelopmentPlan } },
      preHandler: read,
    },
    async (req) =>
      tenantTx(req, async (tx) => {
        const emp = await planForWrite(tx, req, req.params.id);
        if (!canDevelop(req, emp)) throw forbidden("Só o gestor ou o RH podem alterar este PDI");
        await tx.execute(sql`UPDATE hr_development_plans SET
            title = coalesce(${req.body.title ?? null}, title), status = coalesce(${req.body.status ?? null}, status)
          WHERE id = ${req.params.id}`);
        await audit(tx, req, {
          action: "hr.pdi.updated",
          entityType: "hr_development_plan",
          entityId: req.params.id,
          metadata: { fields: Object.keys(req.body) },
        });
        return (await loadPlans(tx, req, sql`p.id = ${req.params.id}`))[0]!;
      }),
  );

  r.post(
    "/hr/development-plans/:id/actions",
    {
      schema: { tags: ["hr"], params: Id, body: CreateActionRequest, response: { 201: DevelopmentPlan } },
      preHandler: read,
    },
    async (req, reply) => {
      const plan = await tenantTx(req, async (tx) => {
        const emp = await planForWrite(tx, req, req.params.id);
        if (!canDevelop(req, emp)) throw forbidden("Só o gestor ou o RH podem incluir ações neste PDI");
        const b = req.body;
        await ensureCompetency(tx, b.competencyId);
        let taskId: string | null = null;
        if (b.createTask) {
          if (!emp.userId)
            throw badRequest(
              "A pessoa não tem usuário vinculado; desmarque a criação da tarefa ou vincule o usuário",
            );
          const t = await tx.execute<{ id: string }>(sql`INSERT INTO action_tasks
              (tenant_id, title, description, owner_user_id, due_date, priority, status, created_by)
            VALUES (${req.tenant!.tenantId}, ${`PDI: ${b.action}`.slice(0, 300)},
              ${[`Objetivo: ${b.objective}`, b.successIndicator ? `Indicador: ${b.successIndicator}` : null].filter(Boolean).join(" · ")},
              ${emp.userId}, ${b.dueDate ?? null}::date, 'medium', 'pending', ${uid(req)})
            RETURNING id`);
          taskId = t.rows[0]!.id;
        }
        const ins = await tx.execute<{ id: string }>(sql`INSERT INTO hr_development_actions
            (tenant_id, plan_id, competency_id, objective, action, responsible, success_indicator, due_date, task_id)
          VALUES (${req.tenant!.tenantId}, ${req.params.id}, ${b.competencyId ?? null}, ${b.objective}, ${b.action},
            ${b.responsible ?? null}, ${b.successIndicator ?? null}, ${b.dueDate ?? null}::date, ${taskId})
          RETURNING id`);
        await audit(tx, req, {
          action: "hr.pdi.action.created",
          entityType: "hr_development_action",
          entityId: ins.rows[0]!.id,
          metadata: { planId: req.params.id, taskId },
        });
        return (await loadPlans(tx, req, sql`p.id = ${req.params.id}`))[0]!;
      });
      return reply.status(201).send(plan);
    },
  );

  r.patch(
    "/hr/development-actions/:id",
    {
      schema: { tags: ["hr"], params: Id, body: UpdateActionRequest, response: { 200: DevelopmentPlan } },
      preHandler: read,
    },
    async (req) =>
      tenantTx(req, async (tx) => {
        const a = await tx.execute<{
          plan_id: string;
          status: ActionStatus;
          progress_pct: number;
          task_id: string | null;
        }>(
          sql`SELECT plan_id, status, progress_pct, task_id FROM hr_development_actions WHERE id = ${req.params.id}`,
        );
        const cur = a.rows[0];
        if (!cur) throw notFound("Ação do PDI");
        const emp = await planForWrite(tx, req, cur.plan_id);
        const b = req.body;
        const manager = canDevelop(req, emp);
        if (!manager) {
          // A própria pessoa só atualiza o andamento das suas ações.
          const onlyProgress = Object.keys(b).every((k) => k === "status" || k === "progressPct");
          if (emp.relation !== "self" || !onlyProgress)
            throw forbidden("Você pode atualizar só o andamento das suas ações");
        }
        await ensureCompetency(tx, b.competencyId);
        const status = b.status ?? cur.status;
        const progress =
          status === "done" ? 100 : (b.progressPct ?? (b.status === "not_started" ? 0 : cur.progress_pct));
        const has = (k: keyof typeof b) => Object.prototype.hasOwnProperty.call(b, k) && b[k] !== undefined;
        await tx.execute(sql`UPDATE hr_development_actions SET
            competency_id = ${has("competencyId") ? (b.competencyId ?? null) : sql`competency_id`},
            objective = coalesce(${b.objective ?? null}, objective),
            action = coalesce(${b.action ?? null}, action),
            responsible = ${has("responsible") ? (b.responsible ?? null) : sql`responsible`},
            success_indicator = ${has("successIndicator") ? (b.successIndicator ?? null) : sql`success_indicator`},
            due_date = ${has("dueDate") ? sql`${b.dueDate ?? null}::date` : sql`due_date`},
            status = ${status}, progress_pct = ${progress}
          WHERE id = ${req.params.id}`);
        // Mantém a tarefa do SCI em sincronia (mesma tarefa, sem cópia).
        if (cur.task_id && status !== cur.status) {
          const ts = TASK_OF_ACTION[status];
          await tx.execute(sql`UPDATE action_tasks SET status = ${ts},
              completed_at = CASE WHEN ${ts} = 'done' THEN coalesce(completed_at, now()) ELSE NULL END
            WHERE id = ${cur.task_id}`);
        }
        await audit(tx, req, {
          action: "hr.pdi.action.updated",
          entityType: "hr_development_action",
          entityId: req.params.id,
          metadata: { fields: Object.keys(b), status },
        });
        return (await loadPlans(tx, req, sql`p.id = ${cur.plan_id}`))[0]!;
      }),
  );

  // --- Feedbacks -----------------------------------------------------------------------
  r.get(
    "/hr/feedbacks",
    {
      schema: {
        tags: ["hr"],
        querystring: z.object({ employeeId: z.uuid().optional() }),
        response: { 200: z.array(Feedback) },
      },
      preHandler: read,
    },
    async (req) =>
      tenantTx(req, async (tx) => {
        const rows = await tx.execute<FeedbackRow>(sql`${feedbackSelect(req)}
          ${req.query.employeeId ? sql`AND f.employee_id = ${req.query.employeeId}` : sql``}
          ORDER BY f.status = 'shared', f.given_at DESC, f.created_at DESC LIMIT 300`);
        return rows.rows.map((x) => toFeedback(req, x));
      }),
  );

  r.post(
    "/hr/feedbacks",
    { schema: { tags: ["hr"], body: CreateFeedbackRequest, response: { 201: Feedback } }, preHandler: read },
    async (req, reply) => {
      const fb = await tenantTx(req, async (tx) => {
        const emp = await getVisible(tx, req, req.body.employeeId);
        if (!canDevelop(req, emp))
          throw forbidden("Só o gestor ou o RH podem registrar feedback para esta pessoa");
        await ensureCompetency(tx, req.body.competencyId);
        const role = emp.relation === "team" ? "manager" : "hr";
        const ins = await tx.execute<{ id: string }>(sql`INSERT INTO hr_feedbacks
            (tenant_id, employee_id, author_user_id, author_role, type, competency_id, content, agreed_action)
          VALUES (${req.tenant!.tenantId}, ${emp.id}, ${uid(req)}, ${role}, ${req.body.type},
            ${req.body.competencyId ?? null}, ${req.body.content}, ${req.body.agreedAction ?? null})
          RETURNING id`);
        const id = ins.rows[0]!.id;
        await audit(tx, req, {
          action: "hr.feedback.drafted",
          entityType: "hr_feedback",
          entityId: id,
          metadata: { employeeId: emp.id },
        });
        return toFeedback(
          req,
          (await tx.execute<FeedbackRow>(sql`${feedbackSelect(req)} AND f.id = ${id}`)).rows[0]!,
        );
      });
      return reply.status(201).send(fb);
    },
  );

  r.patch(
    "/hr/feedbacks/:id",
    {
      schema: { tags: ["hr"], params: Id, body: UpdateFeedbackRequest, response: { 200: Feedback } },
      preHandler: read,
    },
    async (req) =>
      tenantTx(req, async (tx) => {
        await myDraft(tx, req, req.params.id);
        const b = req.body;
        await ensureCompetency(tx, b.competencyId);
        await tx.execute(sql`UPDATE hr_feedbacks SET type = coalesce(${b.type ?? null}, type),
            content = coalesce(${b.content ?? null}, content),
            competency_id = ${b.competencyId !== undefined ? (b.competencyId ?? null) : sql`competency_id`},
            agreed_action = ${b.agreedAction !== undefined ? (b.agreedAction ?? null) : sql`agreed_action`}
          WHERE id = ${req.params.id}`);
        await audit(tx, req, {
          action: "hr.feedback.updated",
          entityType: "hr_feedback",
          entityId: req.params.id,
        });
        return toFeedback(
          req,
          (await tx.execute<FeedbackRow>(sql`${feedbackSelect(req)} AND f.id = ${req.params.id}`)).rows[0]!,
        );
      }),
  );

  r.post(
    "/hr/feedbacks/:id/share",
    { schema: { tags: ["hr"], params: Id, response: { 200: Feedback } }, preHandler: read },
    async (req) =>
      tenantTx(req, async (tx) => {
        const f = await myDraft(tx, req, req.params.id);
        // A pessoa ainda precisa estar no escopo de quem compartilha.
        const emp = await getVisible(tx, req, f.employee_id);
        if (!canDevelop(req, emp)) throw forbidden("Você não é mais gestor nem RH desta pessoa");
        await tx.execute(sql`UPDATE hr_feedbacks SET status = 'shared', shared_at = now(), given_at = current_date
          WHERE id = ${req.params.id}`);
        await audit(tx, req, {
          action: "hr.feedback.shared",
          entityType: "hr_feedback",
          entityId: req.params.id,
          metadata: { employeeId: f.employee_id },
        });
        return toFeedback(
          req,
          (await tx.execute<FeedbackRow>(sql`${feedbackSelect(req)} AND f.id = ${req.params.id}`)).rows[0]!,
        );
      }),
  );

  r.delete(
    "/hr/feedbacks/:id",
    { schema: { tags: ["hr"], params: Id }, preHandler: read },
    async (req, reply) => {
      await tenantTx(req, async (tx) => {
        await myDraft(tx, req, req.params.id);
        await tx.execute(sql`DELETE FROM hr_feedbacks WHERE id = ${req.params.id}`);
        await audit(tx, req, {
          action: "hr.feedback.draft_deleted",
          entityType: "hr_feedback",
          entityId: req.params.id,
        });
      });
      return reply.status(204).send();
    },
  );

  // --- Treinamentos ----------------------------------------------------------------------
  r.get(
    "/hr/trainings",
    { schema: { tags: ["hr"], response: { 200: z.array(Training) } }, preHandler: read },
    async (req) =>
      tenantTx(req, async (tx) => {
        const rows = await tx.execute<{
          id: string;
          title: string;
          category: string | null;
          competency_id: string | null;
          competency_name: string | null;
          format: string | null;
          hours: string | null;
          audience: string | null;
          status: "available" | "archived";
          enrolled: number;
          completed: number;
        }>(sql`WITH RECURSIVE ${visCte(req)}
          SELECT t.id, t.title, t.category, t.competency_id, c.name AS competency_name, t.format, t.hours, t.audience, t.status,
            (SELECT count(*)::int FROM hr_training_enrollments en JOIN vis ON vis.id = en.employee_id
              WHERE en.training_id = t.id AND en.status <> 'cancelled') AS enrolled,
            (SELECT count(*)::int FROM hr_training_enrollments en JOIN vis ON vis.id = en.employee_id
              WHERE en.training_id = t.id AND en.status = 'completed') AS completed
          FROM hr_trainings t LEFT JOIN hr_competencies c ON c.id = t.competency_id
          WHERE t.status = 'available' ORDER BY lower(t.title)`);
        return rows.rows.map((t) => ({
          id: t.id,
          title: t.title,
          category: t.category,
          competencyId: t.competency_id,
          competencyName: t.competency_name,
          format: t.format,
          hours: t.hours === null ? null : Number(t.hours),
          audience: t.audience,
          status: t.status,
          enrolled: t.enrolled,
          completed: t.completed,
        }));
      }),
  );

  async function saveTraining(
    req: FastifyRequest,
    id: string | null,
    b: z.infer<typeof UpsertTrainingRequest>,
  ) {
    return tenantTx(req, async (tx) => {
      await ensureCompetency(tx, b.competencyId);
      const res = id
        ? await tx.execute<{
            id: string;
          }>(sql`UPDATE hr_trainings SET title = ${b.title}, category = ${b.category ?? null},
            competency_id = ${b.competencyId ?? null}, format = ${b.format ?? null}, hours = ${b.hours ?? null},
            audience = ${b.audience ?? null}, status = ${b.status ?? "available"} WHERE id = ${id} RETURNING id`)
        : await tx.execute<{
            id: string;
          }>(sql`INSERT INTO hr_trainings (tenant_id, title, category, competency_id, format, hours, audience)
            VALUES (${req.tenant!.tenantId}, ${b.title}, ${b.category ?? null}, ${b.competencyId ?? null}, ${b.format ?? null},
              ${b.hours ?? null}, ${b.audience ?? null}) RETURNING id`);
      if (!res.rows[0]) throw notFound("Treinamento");
      await audit(tx, req, {
        action: id ? "hr.training.updated" : "hr.training.created",
        entityType: "hr_training",
        entityId: res.rows[0].id,
        metadata: { title: b.title },
      });
      return { id: res.rows[0].id };
    });
  }
  r.post(
    "/hr/trainings",
    { schema: { tags: ["hr"], body: UpsertTrainingRequest }, preHandler: manage },
    async (req, reply) => reply.status(201).send(await saveTraining(req, null, req.body)),
  );
  r.put(
    "/hr/trainings/:id",
    { schema: { tags: ["hr"], params: Id, body: UpsertTrainingRequest }, preHandler: manage },
    async (req) => saveTraining(req, req.params.id, req.body),
  );

  r.get(
    "/hr/trainings/:id/enrollments",
    { schema: { tags: ["hr"], params: Id, response: { 200: z.array(Enrollment) } }, preHandler: read },
    async (req) =>
      tenantTx(req, async (tx) => {
        const rows = await tx.execute<EnrollmentRow>(sql`${enrollmentSelect(req)}
          WHERE en.training_id = ${req.params.id} ORDER BY en.status, lower(e.full_name)`);
        return toEnrollments(tx, req, rows.rows);
      }),
  );

  r.post(
    "/hr/trainings/:id/enrollments",
    {
      schema: { tags: ["hr"], params: Id, body: EnrollRequest, response: { 201: z.array(Enrollment) } },
      preHandler: read,
    },
    async (req, reply) => {
      const out = await tenantTx(req, async (tx) => {
        const t = await tx.execute(
          sql`SELECT 1 FROM hr_trainings WHERE id = ${req.params.id} AND status = 'available'`,
        );
        if (!t.rows.length) throw notFound("Treinamento");
        for (const employeeId of new Set(req.body.employeeIds)) {
          const emp = await getVisible(tx, req, employeeId);
          if (!canDevelop(req, emp)) throw forbidden(`Só o gestor ou o RH podem inscrever ${emp.fullName}`);
          await tx.execute(sql`INSERT INTO hr_training_enrollments (tenant_id, training_id, employee_id, created_by)
            VALUES (${req.tenant!.tenantId}, ${req.params.id}, ${emp.id}, ${uid(req)})
            ON CONFLICT (training_id, employee_id) DO UPDATE SET status = 'enrolled', completed_at = NULL
              WHERE hr_training_enrollments.status = 'cancelled'`);
        }
        await audit(tx, req, {
          action: "hr.training.enrolled",
          entityType: "hr_training",
          entityId: req.params.id,
          metadata: { employees: req.body.employeeIds.length },
        });
        const rows = await tx.execute<EnrollmentRow>(sql`${enrollmentSelect(req)}
          WHERE en.training_id = ${req.params.id} ORDER BY en.status, lower(e.full_name)`);
        return toEnrollments(tx, req, rows.rows);
      });
      return reply.status(201).send(out);
    },
  );

  r.patch(
    "/hr/enrollments/:id",
    {
      schema: { tags: ["hr"], params: Id, body: UpdateEnrollmentRequest, response: { 200: Enrollment } },
      preHandler: read,
    },
    async (req) =>
      tenantTx(req, async (tx) => {
        const cur = await tx.execute<EnrollmentRow>(
          sql`${enrollmentSelect(req)} WHERE en.id = ${req.params.id}`,
        );
        const row = cur.rows[0];
        if (!row) throw notFound("Inscrição");
        const emp = await getVisible(tx, req, row.employee_id);
        const manager = canDevelop(req, emp);
        if (!manager && !(emp.relation === "self" && req.body.status !== "cancelled"))
          throw forbidden("Você pode atualizar só o andamento das suas inscrições");
        const done = req.body.status === "completed";
        const completedAt = done ? (req.body.completedAt ?? new Date().toISOString().slice(0, 10)) : null;
        await tx.execute(sql`UPDATE hr_training_enrollments SET status = ${req.body.status}, completed_at = ${completedAt}::date
          WHERE id = ${req.params.id}`);
        await audit(tx, req, {
          action: "hr.training.enrollment.updated",
          entityType: "hr_training_enrollment",
          entityId: req.params.id,
          metadata: { status: req.body.status },
        });
        const fresh = await tx.execute<EnrollmentRow>(
          sql`${enrollmentSelect(req)} WHERE en.id = ${req.params.id}`,
        );
        return (await toEnrollments(tx, req, fresh.rows))[0]!;
      }),
  );

  // --- Resumo de desenvolvimento na ficha ---------------------------------------------
  r.get(
    "/hr/employees/:id/development",
    { schema: { tags: ["hr"], params: Id, response: { 200: EmployeeDevelopment } }, preHandler: read },
    async (req) =>
      tenantTx(req, async (tx) => {
        const emp = await getVisible(tx, req, req.params.id);
        const expected = emp.positionId ? await positionCompetencies(tx, emp.positionId) : [];
        const beh = await visibleProfile(tx, req, emp.id);
        if (beh.profile && emp.relation !== "self") {
          await audit(tx, req, {
            action: "hr.behavioral.viewed",
            entityType: "hr_employee",
            entityId: emp.id,
          });
        }
        const plans = await loadPlans(tx, req, sql`p.employee_id = ${emp.id}`);
        const fbs = await tx.execute<FeedbackRow>(sql`${feedbackSelect(req)} AND f.employee_id = ${emp.id}
          ORDER BY f.given_at DESC LIMIT 50`);
        const ens =
          await tx.execute<EnrollmentRow>(sql`${enrollmentSelect(req)} WHERE en.employee_id = ${emp.id}
          ORDER BY en.created_at DESC`);
        return {
          expectedCompetencies: expected,
          behavioral: beh.profile,
          behavioralState: beh.state,
          plans,
          feedbacks: fbs.rows.map((x) => toFeedback(req, x)),
          enrollments: await toEnrollments(tx, req, ens.rows),
        };
      }),
  );
}
