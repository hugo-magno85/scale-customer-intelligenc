import {
  CreateCycleRequest,
  CreateGoalRequest,
  EmployeePerformance,
  Goal,
  ManagerReviewRequest,
  NineBoxBoard,
  NineBoxPlacement,
  PlaceNineBoxRequest,
  Review,
  ReviewCycle,
  SelfReviewRequest,
  UpdateGoalRequest,
  type Employee,
} from "@sci/contracts";
import { sql, type SQL, type Tx } from "@sci/db";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { badRequest, conflict, forbidden, notFound, pgCode } from "../lib/errors.js";
import { requirePermission, tenantTx } from "../plugins/context.js";
import { getVisible, iso, mapWriteError, uid, visCte } from "./hr.js";

/**
 * RH — Etapa 3: avaliação de desempenho, 9Box e metas.
 * Quem avalia, posiciona e define metas: o gestor da cadeia ("team") ou o RH com hr.employees.manage.
 * A própria pessoa faz a autoavaliação e atualiza o realizado das próprias metas; nunca vê a própria 9Box.
 */

const Id = z.object({ id: z.uuid() });
const can = (req: FastifyRequest, p: string) => req.tenant!.permissions.has(p as never);
const canDevelop = (req: FastifyRequest, e: Pick<Employee, "relation">) =>
  e.relation === "team" || (e.relation === "hr" && can(req, "hr.employees.manage"));
const num = (v: string | number | null) => (v === null ? null : Number(v));
const rel = (req: FastifyRequest) =>
  sql`CASE WHEN e.user_id = ${uid(req)} THEN 'self' WHEN ${can(req, "hr.employees.read")} THEN 'hr' ELSE 'team' END`;

// =============================================================================
// Avaliações
// =============================================================================

type ReviewRow = {
  id: string;
  cycle_id: string;
  cycle_name: string;
  cycle_status: "open" | "closed";
  employee_id: string;
  employee_name: string;
  department_name: string | null;
  relation: "self" | "team" | "hr";
  status: Review["status"];
  self_score: string | null;
  self_comment: string | null;
  manager_score: string | null;
  highlight: string | null;
  develop: string | null;
  summary: string | null;
  reviewer_name: string | null;
  completed_at: string | Date | null;
};

const reviewSelect = (req: FastifyRequest, where: SQL) => sql`WITH RECURSIVE ${visCte(req)}
  SELECT r.id, r.cycle_id, c.name AS cycle_name, c.status AS cycle_status, r.employee_id,
    e.full_name AS employee_name, d.name AS department_name, ${rel(req)} AS relation, r.status,
    r.self_score, r.self_comment, r.manager_score, hc.name AS highlight, dc.name AS develop, r.summary,
    u.name AS reviewer_name, r.completed_at
  FROM hr_reviews r
  JOIN hr_review_cycles c ON c.id = r.cycle_id
  JOIN hr_employees e ON e.id = r.employee_id JOIN vis ON vis.id = e.id
  LEFT JOIN hr_departments d ON d.id = e.department_id
  LEFT JOIN hr_competencies hc ON hc.id = r.highlight_competency_id
  LEFT JOIN hr_competencies dc ON dc.id = r.develop_competency_id
  LEFT JOIN users u ON u.id = r.reviewer_user_id
  WHERE ${where}`;

function toReview(req: FastifyRequest, r: ReviewRow): Review {
  const self = r.relation === "self";
  const open = r.cycle_status === "open";
  // A pessoa só vê a avaliação do gestor depois de concluída.
  const showManager = !self || r.status === "completed";
  return {
    id: r.id,
    cycleId: r.cycle_id,
    cycleName: r.cycle_name,
    cycleStatus: r.cycle_status,
    employeeId: r.employee_id,
    employeeName: r.employee_name,
    departmentName: r.department_name,
    relation: r.relation,
    status: r.status,
    selfScore: num(r.self_score),
    selfComment: r.self_comment,
    managerScore: showManager ? num(r.manager_score) : null,
    highlightCompetency: showManager ? r.highlight : null,
    developCompetency: showManager ? r.develop : null,
    summary: showManager ? r.summary : null,
    reviewerName: showManager ? r.reviewer_name : null,
    completedAt: r.completed_at ? iso(r.completed_at) : null,
    canSelfReview: self && open && r.status !== "completed",
    canManagerReview: !self && open && r.status !== "completed" && canDevelop(req, { relation: r.relation }),
  };
}

async function loadReview(tx: Tx, req: FastifyRequest, id: string) {
  const r = await tx.execute<ReviewRow>(reviewSelect(req, sql`r.id = ${id}`));
  if (!r.rows[0]) throw notFound("Avaliação");
  return toReview(req, r.rows[0]);
}

async function ensureCompetency(tx: Tx, id: string | null | undefined) {
  if (!id) return;
  const r = await tx.execute(sql`SELECT 1 FROM hr_competencies WHERE id = ${id}`);
  if (!r.rows.length) throw badRequest("Competência inválida para esta empresa");
}

// =============================================================================
// 9Box
// =============================================================================

type PlacementRow = {
  id: string;
  employee_id: string;
  employee_name: string;
  department_name: string | null;
  position_title: string | null;
  relation: "self" | "team" | "hr";
  performance: string;
  potential: string;
  notes: string | null;
  source: "manual" | "imported";
  placed_by_name: string | null;
  placed_at: string | Date;
};
const placementSelect = (req: FastifyRequest, where: SQL) => sql`WITH RECURSIVE ${visCte(req)},
  lp AS (SELECT DISTINCT ON (employee_id) * FROM hr_ninebox_placements ORDER BY employee_id, placed_at DESC)
  SELECT lp.id, lp.employee_id, e.full_name AS employee_name, d.name AS department_name, p.title AS position_title,
    ${rel(req)} AS relation, lp.performance, lp.potential, lp.notes, lp.source, u.name AS placed_by_name, lp.placed_at
  FROM lp JOIN hr_employees e ON e.id = lp.employee_id JOIN vis ON vis.id = e.id
  LEFT JOIN hr_departments d ON d.id = e.department_id
  LEFT JOIN hr_positions p ON p.id = e.position_id
  LEFT JOIN users u ON u.id = lp.placed_by
  -- A própria pessoa nunca vê a sua posição na 9Box.
  WHERE e.user_id IS DISTINCT FROM ${uid(req)} AND e.status <> 'terminated' AND ${where}`;
const toPlacement = (req: FastifyRequest, r: PlacementRow): NineBoxPlacement => ({
  id: r.id,
  employeeId: r.employee_id,
  employeeName: r.employee_name,
  departmentName: r.department_name,
  positionTitle: r.position_title,
  performance: Number(r.performance),
  potential: Number(r.potential),
  notes: r.notes,
  source: r.source,
  placedByName: r.placed_by_name,
  placedAt: iso(r.placed_at),
  canPlace: canDevelop(req, { relation: r.relation }),
});

// =============================================================================
// Metas
// =============================================================================

type GoalRow = {
  id: string;
  employee_id: string;
  employee_name: string;
  department_name: string | null;
  relation: "self" | "team" | "hr";
  period: string;
  indicator: string;
  target: string;
  actual: string | null;
  status: "active" | "cancelled";
  updated_at: string | Date;
};
const goalSelect = (req: FastifyRequest, where: SQL) => sql`WITH RECURSIVE ${visCte(req)}
  SELECT g.id, g.employee_id, e.full_name AS employee_name, d.name AS department_name, ${rel(req)} AS relation,
    g.period, g.indicator, g.target, g.actual, g.status, g.updated_at
  FROM hr_goals g JOIN hr_employees e ON e.id = g.employee_id JOIN vis ON vis.id = e.id
  LEFT JOIN hr_departments d ON d.id = e.department_id
  WHERE ${where}`;
function toGoal(req: FastifyRequest, r: GoalRow): Goal {
  const target = Number(r.target);
  const actual = num(r.actual);
  return {
    id: r.id,
    employeeId: r.employee_id,
    employeeName: r.employee_name,
    departmentName: r.department_name,
    period: r.period,
    indicator: r.indicator,
    target,
    actual,
    attainmentPct: actual === null ? null : Math.round((actual / target) * 100),
    status: r.status,
    updatedAt: iso(r.updated_at),
    canManage: canDevelop(req, { relation: r.relation }),
    canUpdateActual:
      r.status === "active" && (r.relation === "self" || canDevelop(req, { relation: r.relation })),
  };
}

// =============================================================================
// Rotas
// =============================================================================

export async function hrPerformanceRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const read = requirePermission("hr.access");
  const manage = requirePermission("hr.access", "hr.employees.read", "hr.employees.manage");

  // --- Ciclos ------------------------------------------------------------------------
  r.get(
    "/hr/review-cycles",
    { schema: { tags: ["hr"], response: { 200: z.array(ReviewCycle) } }, preHandler: read },
    async (req) =>
      tenantTx(req, async (tx) => {
        const rows = await tx.execute<{
          id: string;
          name: string;
          starts_on: string | null;
          ends_on: string | null;
          status: "open" | "closed";
          total: number;
          completed: number;
          self_done: number;
        }>(sql`WITH RECURSIVE ${visCte(req)}
          SELECT c.id, c.name, c.starts_on::text AS starts_on, c.ends_on::text AS ends_on, c.status,
            count(r.id)::int AS total,
            count(r.id) FILTER (WHERE r.status = 'completed')::int AS completed,
            count(r.id) FILTER (WHERE r.self_score IS NOT NULL)::int AS self_done
          FROM hr_review_cycles c
          LEFT JOIN hr_reviews r ON r.cycle_id = c.id AND EXISTS (SELECT 1 FROM vis WHERE vis.id = r.employee_id)
          GROUP BY c.id ORDER BY c.status = 'closed', c.created_at DESC`);
        return rows.rows.map((c) => ({
          id: c.id,
          name: c.name,
          startsOn: c.starts_on,
          endsOn: c.ends_on,
          status: c.status,
          total: c.total,
          completed: c.completed,
          selfDone: c.self_done,
        }));
      }),
  );

  r.post(
    "/hr/review-cycles",
    { schema: { tags: ["hr"], body: CreateCycleRequest }, preHandler: manage },
    async (req, reply) => {
      const out = await tenantTx(req, async (tx) => {
        const b = req.body;
        try {
          const c = await tx.execute<{ id: string }>(sql`INSERT INTO hr_review_cycles
              (tenant_id, name, starts_on, ends_on, created_by)
            VALUES (${req.tenant!.tenantId}, ${b.name}, ${b.startsOn ?? null}::date, ${b.endsOn ?? null}::date, ${uid(req)})
            RETURNING id`);
          const id = c.rows[0]!.id;
          let reviews = 0;
          if (b.includeAllActive) {
            const ins = await tx.execute(sql`INSERT INTO hr_reviews (tenant_id, cycle_id, employee_id)
              SELECT ${req.tenant!.tenantId}, ${id}, e.id FROM hr_employees e WHERE e.status = 'active'
              RETURNING id`);
            reviews = ins.rows.length;
          }
          await audit(tx, req, {
            action: "hr.review_cycle.created",
            entityType: "hr_review_cycle",
            entityId: id,
            metadata: { name: b.name, reviews },
          });
          return { id, reviews };
        } catch (err) {
          if (pgCode(err) === "23505") throw conflict("Já existe um ciclo com esse nome");
          mapWriteError(err);
        }
      });
      return reply.status(201).send(out);
    },
  );

  r.patch(
    "/hr/review-cycles/:id",
    {
      schema: { tags: ["hr"], params: Id, body: z.object({ status: z.enum(["open", "closed"]) }) },
      preHandler: manage,
    },
    async (req) =>
      tenantTx(req, async (tx) => {
        const u = await tx.execute(
          sql`UPDATE hr_review_cycles SET status = ${req.body.status} WHERE id = ${req.params.id} RETURNING id`,
        );
        if (!u.rows.length) throw notFound("Ciclo");
        await audit(tx, req, {
          action: req.body.status === "closed" ? "hr.review_cycle.closed" : "hr.review_cycle.reopened",
          entityType: "hr_review_cycle",
          entityId: req.params.id,
        });
        return { status: req.body.status };
      }),
  );

  // --- Avaliações ----------------------------------------------------------------------
  r.get(
    "/hr/reviews",
    {
      schema: {
        tags: ["hr"],
        querystring: z.object({
          cycleId: z.uuid().optional(),
          employeeId: z.uuid().optional(),
          status: z.enum(["pending", "self_done", "completed"]).optional(),
        }),
        response: { 200: z.array(Review) },
      },
      preHandler: read,
    },
    async (req) =>
      tenantTx(req, async (tx) => {
        const q = req.query;
        const w: SQL[] = [sql`true`];
        if (q.cycleId) w.push(sql`r.cycle_id = ${q.cycleId}`);
        if (q.employeeId) w.push(sql`r.employee_id = ${q.employeeId}`);
        if (q.status) w.push(sql`r.status = ${q.status}`);
        const rows = await tx.execute<ReviewRow>(sql`${reviewSelect(req, sql.join(w, sql` AND `))}
          ORDER BY (e.user_id = ${uid(req)}) DESC, r.status = 'completed', lower(e.full_name) LIMIT 1000`);
        return rows.rows.map((x) => toReview(req, x));
      }),
  );

  r.post(
    "/hr/reviews/:id/self",
    {
      schema: { tags: ["hr"], params: Id, body: SelfReviewRequest, response: { 200: Review } },
      preHandler: read,
    },
    async (req) =>
      tenantTx(req, async (tx) => {
        const cur = await loadReview(tx, req, req.params.id);
        if (cur.relation !== "self") throw forbidden("A autoavaliação é feita só pela própria pessoa");
        if (!cur.canSelfReview) throw badRequest("Esta avaliação não aceita mais autoavaliação");
        await tx.execute(sql`UPDATE hr_reviews SET self_score = ${req.body.score},
            self_comment = ${req.body.comment ?? null}, self_submitted_at = now(),
            status = CASE WHEN status = 'pending' THEN 'self_done' ELSE status END
          WHERE id = ${req.params.id}`);
        await audit(tx, req, {
          action: "hr.review.self_submitted",
          entityType: "hr_review",
          entityId: req.params.id,
        });
        return loadReview(tx, req, req.params.id);
      }),
  );

  r.post(
    "/hr/reviews/:id/manager",
    {
      schema: { tags: ["hr"], params: Id, body: ManagerReviewRequest, response: { 200: Review } },
      preHandler: read,
    },
    async (req) =>
      tenantTx(req, async (tx) => {
        const cur = await loadReview(tx, req, req.params.id);
        if (!cur.canManagerReview) {
          if (cur.relation === "self") throw forbidden("Você não avalia a si mesmo como gestor");
          if (cur.status === "completed" || cur.cycleStatus === "closed")
            throw badRequest("Esta avaliação já está concluída ou o ciclo foi encerrado");
          throw forbidden("Só o gestor da pessoa ou o RH concluem esta avaliação");
        }
        const b = req.body;
        await ensureCompetency(tx, b.highlightCompetencyId);
        await ensureCompetency(tx, b.developCompetencyId);
        await tx.execute(sql`UPDATE hr_reviews SET manager_score = ${b.score},
            highlight_competency_id = ${b.highlightCompetencyId ?? null},
            develop_competency_id = ${b.developCompetencyId ?? null}, summary = ${b.summary},
            reviewer_user_id = ${uid(req)}, status = 'completed', completed_at = now()
          WHERE id = ${req.params.id}`);
        await audit(tx, req, {
          action: "hr.review.completed",
          entityType: "hr_review",
          entityId: req.params.id,
          metadata: { employeeId: cur.employeeId },
        });
        return loadReview(tx, req, req.params.id);
      }),
  );

  // --- 9Box --------------------------------------------------------------------------
  r.get(
    "/hr/ninebox",
    { schema: { tags: ["hr"], response: { 200: NineBoxBoard } }, preHandler: read },
    async (req) =>
      tenantTx(req, async (tx) => {
        const rows = await tx.execute<PlacementRow>(
          sql`${placementSelect(req, sql`true`)} ORDER BY lower(e.full_name)`,
        );
        const unplaced = await tx.execute<{ id: string; full_name: string; score: string | null }>(sql`
          WITH RECURSIVE ${visCte(req)}
          SELECT e.id, e.full_name,
            (SELECT r.manager_score FROM hr_reviews r WHERE r.employee_id = e.id AND r.status = 'completed'
              ORDER BY r.completed_at DESC LIMIT 1) AS score
          FROM hr_employees e JOIN vis ON vis.id = e.id
          WHERE e.status = 'active' AND e.user_id IS DISTINCT FROM ${uid(req)}
            AND NOT EXISTS (SELECT 1 FROM hr_ninebox_placements n WHERE n.employee_id = e.id)
          ORDER BY lower(e.full_name)`);
        if (rows.rows.length) {
          await audit(tx, req, {
            action: "hr.ninebox.viewed",
            entityType: "hr_ninebox",
            metadata: { placements: rows.rows.length },
          });
        }
        return {
          placements: rows.rows.map((x) => toPlacement(req, x)),
          unplaced: unplaced.rows.map((u) => ({
            employeeId: u.id,
            employeeName: u.full_name,
            lastManagerScore: num(u.score),
          })),
        };
      }),
  );

  r.post(
    "/hr/ninebox",
    {
      schema: { tags: ["hr"], body: PlaceNineBoxRequest, response: { 201: NineBoxPlacement } },
      preHandler: read,
    },
    async (req, reply) => {
      const p = await tenantTx(req, async (tx) => {
        const emp = await getVisible(tx, req, req.body.employeeId);
        if (emp.relation === "self") throw forbidden("Ninguém posiciona a si mesmo na 9Box");
        if (!canDevelop(req, emp)) throw forbidden("Só o gestor da pessoa ou o RH posicionam na 9Box");
        const cycle = await tx.execute<{ id: string }>(
          sql`SELECT id FROM hr_review_cycles WHERE status = 'open' ORDER BY created_at DESC LIMIT 1`,
        );
        const ins = await tx.execute<{ id: string }>(sql`INSERT INTO hr_ninebox_placements
            (tenant_id, employee_id, cycle_id, performance, potential, notes, placed_by)
          VALUES (${req.tenant!.tenantId}, ${emp.id}, ${cycle.rows[0]?.id ?? null}, ${req.body.performance},
            ${req.body.potential}, ${req.body.notes ?? null}, ${uid(req)})
          RETURNING id`);
        await audit(tx, req, {
          action: "hr.ninebox.placed",
          entityType: "hr_employee",
          entityId: emp.id,
          metadata: { placementId: ins.rows[0]!.id },
        });
        const row = await tx.execute<PlacementRow>(placementSelect(req, sql`lp.id = ${ins.rows[0]!.id}`));
        return toPlacement(req, row.rows[0]!);
      });
      return reply.status(201).send(p);
    },
  );

  // --- Metas -------------------------------------------------------------------------
  r.get(
    "/hr/goals",
    {
      schema: {
        tags: ["hr"],
        querystring: z.object({ employeeId: z.uuid().optional(), period: z.string().max(40).optional() }),
        response: { 200: z.array(Goal) },
      },
      preHandler: read,
    },
    async (req) =>
      tenantTx(req, async (tx) => {
        const w: SQL[] = [sql`g.status = 'active'`];
        if (req.query.employeeId) w.push(sql`g.employee_id = ${req.query.employeeId}`);
        if (req.query.period) w.push(sql`g.period = ${req.query.period}`);
        const rows = await tx.execute<GoalRow>(sql`${goalSelect(req, sql.join(w, sql` AND `))}
          ORDER BY (e.user_id = ${uid(req)}) DESC, lower(e.full_name), g.period DESC LIMIT 1000`);
        return rows.rows.map((x) => toGoal(req, x));
      }),
  );

  r.post(
    "/hr/goals",
    { schema: { tags: ["hr"], body: CreateGoalRequest, response: { 201: Goal } }, preHandler: read },
    async (req, reply) => {
      const g = await tenantTx(req, async (tx) => {
        const emp = await getVisible(tx, req, req.body.employeeId);
        if (!canDevelop(req, emp)) throw forbidden("Só o gestor da pessoa ou o RH definem metas");
        const b = req.body;
        const ins = await tx.execute<{ id: string }>(sql`INSERT INTO hr_goals
            (tenant_id, employee_id, period, indicator, target, actual, created_by)
          VALUES (${req.tenant!.tenantId}, ${emp.id}, ${b.period}, ${b.indicator}, ${b.target}, ${b.actual ?? null}, ${uid(req)})
          RETURNING id`);
        await audit(tx, req, {
          action: "hr.goal.created",
          entityType: "hr_goal",
          entityId: ins.rows[0]!.id,
          metadata: { employeeId: emp.id },
        });
        return toGoal(
          req,
          (await tx.execute<GoalRow>(goalSelect(req, sql`g.id = ${ins.rows[0]!.id}`))).rows[0]!,
        );
      });
      return reply.status(201).send(g);
    },
  );

  r.patch(
    "/hr/goals/:id",
    {
      schema: { tags: ["hr"], params: Id, body: UpdateGoalRequest, response: { 200: Goal } },
      preHandler: read,
    },
    async (req) =>
      tenantTx(req, async (tx) => {
        const cur = await tx.execute<GoalRow>(goalSelect(req, sql`g.id = ${req.params.id}`));
        if (!cur.rows[0]) throw notFound("Meta");
        const g = toGoal(req, cur.rows[0]);
        const b = req.body;
        const onlyActual = Object.keys(b).every((k) => k === "actual");
        if (!g.canManage && !(onlyActual && g.canUpdateActual))
          throw forbidden("Você pode atualizar só o realizado das suas metas");
        if (!g.canManage && g.status !== "active") throw badRequest("Meta cancelada");
        const has = (k: keyof typeof b) => Object.prototype.hasOwnProperty.call(b, k) && b[k] !== undefined;
        await tx.execute(sql`UPDATE hr_goals SET
            indicator = coalesce(${b.indicator ?? null}, indicator),
            period = coalesce(${b.period ?? null}, period),
            target = coalesce(${b.target ?? null}, target),
            actual = ${has("actual") ? (b.actual ?? null) : sql`actual`},
            status = coalesce(${b.status ?? null}, status)
          WHERE id = ${req.params.id}`);
        await audit(tx, req, {
          action: "hr.goal.updated",
          entityType: "hr_goal",
          entityId: req.params.id,
          metadata: { fields: Object.keys(b) },
        });
        return toGoal(
          req,
          (await tx.execute<GoalRow>(goalSelect(req, sql`g.id = ${req.params.id}`))).rows[0]!,
        );
      }),
  );

  // --- Ficha ----------------------------------------------------------------------------
  r.get(
    "/hr/employees/:id/performance",
    { schema: { tags: ["hr"], params: Id, response: { 200: EmployeePerformance } }, preHandler: read },
    async (req) =>
      tenantTx(req, async (tx) => {
        const emp = await getVisible(tx, req, req.params.id);
        const reviews = await tx.execute<ReviewRow>(
          sql`${reviewSelect(req, sql`r.employee_id = ${emp.id}`)} ORDER BY c.created_at DESC`,
        );
        const goals = await tx.execute<GoalRow>(
          sql`${goalSelect(req, sql`g.employee_id = ${emp.id} AND g.status = 'active'`)} ORDER BY g.period DESC`,
        );
        const nb = await tx.execute<PlacementRow>(placementSelect(req, sql`e.id = ${emp.id}`));
        return {
          reviews: reviews.rows.map((x) => toReview(req, x)),
          goals: goals.rows.map((x) => toGoal(req, x)),
          ninebox: nb.rows[0] ? toPlacement(req, nb.rows[0]) : null,
        };
      }),
  );
}
