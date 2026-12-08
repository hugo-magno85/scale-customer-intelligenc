import {
  CreateEmployeeRequest,
  Department,
  Employee,
  EmployeeList,
  EmployeeListQuery,
  EmployeeTimeline,
  HrDashboard,
  HrMe,
  LinkableUser,
  Position,
  UpdateEmployeeRequest,
  UpsertDepartmentRequest,
  UpsertPositionRequest,
  type EmployeeEventType,
} from "@sci/contracts";
import { sql, type SQL, type Tx } from "@sci/db";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { badRequest, conflict, notFound, pgCode } from "../lib/errors.js";
import { requirePermission, tenantTx } from "../plugins/context.js";

/**
 * RH | Gestão de Pessoas — Etapa 1 (fundação).
 * Escopo de leitura (além do RLS por tenant):
 *   - hr.employees.read → todos os colaboradores do tenant ("all");
 *   - hr.access         → a própria ficha + subordinados diretos e indiretos ("team"/"self").
 * Escrita só com hr.employees.manage. Toda alteração é auditada; leitura de ficha alheia também.
 */

type Scope = "all" | "team" | "self";
export const MAX_DEPTH = 25;

const Id = z.object({ id: z.uuid() });
const ListArchived = z.object({ includeArchived: z.coerce.boolean().default(false) });

export const isAll = (req: FastifyRequest) => req.tenant!.permissions.has("hr.employees.read");
export const uid = (req: FastifyRequest) => req.auth!.userId;

/**
 * CTE `vis(id)`: colaboradores que quem consulta pode ver. Para "all", todos; senão a própria
 * ficha (pelo usuário vinculado) e a cadeia de subordinados.
 */
export function visCte(req: FastifyRequest): SQL {
  if (isAll(req)) return sql`vis AS (SELECT id FROM hr_employees)`;
  return sql`me AS (SELECT id FROM hr_employees WHERE user_id = ${uid(req)}),
    team AS (
      SELECT e.id, 1 AS depth FROM hr_employees e JOIN me ON e.manager_id = me.id
      UNION ALL
      SELECT e.id, t.depth + 1 FROM hr_employees e JOIN team t ON e.manager_id = t.id
      WHERE t.depth < ${MAX_DEPTH}
    ),
    vis AS (SELECT id FROM me UNION SELECT id FROM team)`;
}

const employeeSelect = (req: FastifyRequest) => sql`
  SELECT e.id, e.user_id, u.name AS user_name, e.full_name, e.email, e.phone,
    e.department_id, d.name AS department_name, e.position_id, p.title AS position_title,
    e.manager_id, m.full_name AS manager_name, e.hired_at::text AS hired_at, e.status,
    e.employment_type, e.work_mode, e.terminated_at::text AS terminated_at,
    (SELECT count(*)::int FROM hr_employees r WHERE r.manager_id = e.id AND r.status <> 'terminated') AS direct_reports,
    CASE WHEN e.user_id = ${uid(req)} THEN 'self' WHEN ${isAll(req)} THEN 'hr' ELSE 'team' END AS relation,
    e.created_at, e.updated_at
  FROM hr_employees e
  JOIN vis ON vis.id = e.id
  LEFT JOIN users u ON u.id = e.user_id
  LEFT JOIN hr_departments d ON d.id = e.department_id
  LEFT JOIN hr_positions p ON p.id = e.position_id
  LEFT JOIN hr_employees m ON m.id = e.manager_id`;

type EmployeeRow = {
  id: string;
  user_id: string | null;
  user_name: string | null;
  full_name: string;
  email: string | null;
  phone: string | null;
  department_id: string | null;
  department_name: string | null;
  position_id: string | null;
  position_title: string | null;
  manager_id: string | null;
  manager_name: string | null;
  hired_at: string | null;
  status: Employee["status"];
  employment_type: Employee["employmentType"];
  work_mode: Employee["workMode"];
  terminated_at: string | null;
  direct_reports: number;
  relation: Employee["relation"];
  created_at: string | Date;
  updated_at: string | Date;
};

export const iso = (v: string | Date) => new Date(v).toISOString();

function toEmployee(r: EmployeeRow): Employee {
  return {
    id: r.id,
    userId: r.user_id,
    userName: r.user_name,
    fullName: r.full_name,
    email: r.email,
    phone: r.phone,
    departmentId: r.department_id,
    departmentName: r.department_name,
    positionId: r.position_id,
    positionTitle: r.position_title,
    managerId: r.manager_id,
    managerName: r.manager_name,
    hiredAt: r.hired_at,
    status: r.status,
    employmentType: r.employment_type,
    workMode: r.work_mode,
    terminatedAt: r.terminated_at,
    directReports: r.direct_reports,
    relation: r.relation,
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
}

export async function scopeOf(tx: Tx, req: FastifyRequest): Promise<{ scope: Scope; selfId: string | null }> {
  const r = await tx.execute<{ id: string }>(sql`SELECT id FROM hr_employees WHERE user_id = ${uid(req)}`);
  const selfId = r.rows[0]?.id ?? null;
  if (isAll(req)) return { scope: "all", selfId };
  if (!selfId) return { scope: "self", selfId };
  const t = await tx.execute<{ n: number }>(
    sql`SELECT count(*)::int AS n FROM hr_employees WHERE manager_id = ${selfId}`,
  );
  return { scope: (t.rows[0]?.n ?? 0) > 0 ? "team" : "self", selfId };
}

/** Lê um colaborador respeitando o escopo; 404 se não existe OU se não é visível (não revela existência). */
export async function getVisible(tx: Tx, req: FastifyRequest, id: string): Promise<Employee> {
  const r = await tx.execute<EmployeeRow>(
    sql`WITH RECURSIVE ${visCte(req)} ${employeeSelect(req)} WHERE e.id = ${id}`,
  );
  const row = r.rows[0];
  if (!row) throw notFound("Colaborador");
  return toEmployee(row);
}

// --- Validações de escrita ----------------------------------------------------

async function nameOf(tx: Tx, table: "hr_departments" | "hr_positions" | "hr_employees", id: string | null) {
  if (!id) return null;
  const col = table === "hr_departments" ? sql`name` : table === "hr_positions" ? sql`title` : sql`full_name`;
  const r = await tx.execute<{ n: string }>(sql`SELECT ${col} AS n FROM ${sql.raw(table)} WHERE id = ${id}`);
  return r.rows[0]?.n ?? null;
}

async function ensureActive(tx: Tx, table: "hr_departments" | "hr_positions", id: string, what: string) {
  const r = await tx.execute<{ archived: boolean }>(
    sql`SELECT archived_at IS NOT NULL AS archived FROM ${sql.raw(table)} WHERE id = ${id}`,
  );
  if (!r.rows[0]) throw badRequest(`${what} inválido para esta empresa`);
  if (r.rows[0].archived) throw badRequest(`${what} está arquivado`);
}

/** O novo gestor não pode ser o próprio colaborador nem alguém abaixo dele (evita ciclo). */
async function ensureManager(tx: Tx, employeeId: string | null, managerId: string) {
  const r = await tx.execute<{ status: string }>(
    sql`SELECT status FROM hr_employees WHERE id = ${managerId}`,
  );
  if (!r.rows[0]) throw badRequest("Gestor inválido para esta empresa");
  if (r.rows[0].status === "terminated") throw badRequest("O gestor está desligado");
  if (!employeeId) return;
  if (employeeId === managerId) throw badRequest("O colaborador não pode ser o próprio gestor");
  const c = await tx.execute<{ hit: boolean }>(sql`
    WITH RECURSIVE sub AS (
      SELECT id, 1 AS depth FROM hr_employees WHERE manager_id = ${employeeId}
      UNION ALL
      SELECT e.id, s.depth + 1 FROM hr_employees e JOIN sub s ON e.manager_id = s.id WHERE s.depth < ${MAX_DEPTH}
    )
    SELECT EXISTS (SELECT 1 FROM sub WHERE id = ${managerId}) AS hit`);
  if (c.rows[0]?.hit) throw badRequest("O gestor escolhido está abaixo deste colaborador na hierarquia");
}

async function ensureUserLinkable(tx: Tx, userId: string, employeeId: string | null) {
  const m = await tx.execute<{ ok: boolean }>(
    sql`SELECT true AS ok FROM tenant_memberships WHERE user_id = ${userId} AND tenant_id = app.current_tenant()`,
  );
  if (!m.rows[0]) throw badRequest("Usuário não pertence a esta empresa");
  const e = await tx.execute<{ id: string }>(
    sql`SELECT id FROM hr_employees WHERE user_id = ${userId} AND id IS DISTINCT FROM ${employeeId}`,
  );
  if (e.rows[0]) throw conflict("Este usuário já tem uma ficha de colaborador");
}

export function mapWriteError(err: unknown): never {
  const code = pgCode(err);
  if (code === "23505") throw conflict("Já existe um registro com estes dados (e-mail ou usuário repetido)");
  if (code === "23503") throw badRequest("Referência inválida para esta empresa");
  if (code === "23514") throw badRequest("Dados inconsistentes (verifique situação e datas)");
  throw err;
}

/** Normaliza situação × data de desligamento: só desligado tem data; desligado exige data. */
function normalizeStatus(status: Employee["status"], terminatedAt: string | null | undefined) {
  if (status === "terminated") {
    if (!terminatedAt) throw badRequest("Informe a data de desligamento");
    return terminatedAt;
  }
  return null;
}

async function addEvent(
  tx: Tx,
  req: FastifyRequest,
  employeeId: string,
  type: EmployeeEventType,
  details: Record<string, unknown>,
  effectiveDate?: string | null,
) {
  await tx.execute(sql`INSERT INTO hr_employee_events (tenant_id, employee_id, type, details, effective_date, created_by)
    VALUES (${req.tenant!.tenantId}, ${employeeId}, ${type}, ${JSON.stringify(details)}::jsonb,
      coalesce(${effectiveDate ?? null}::date, current_date), ${uid(req)})`);
}

// --- Rotas --------------------------------------------------------------------

export async function hrRoutes(app: FastifyInstance) {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const read = requirePermission("hr.access");
  const manage = requirePermission("hr.access", "hr.employees.read", "hr.employees.manage");

  // Departamentos ------------------------------------------------------------
  r.get(
    "/hr/departments",
    {
      schema: { tags: ["hr"], querystring: ListArchived, response: { 200: z.array(Department) } },
      preHandler: read,
    },
    async (req) =>
      tenantTx(req, async (tx) => {
        const rows = await tx.execute<{
          id: string;
          name: string;
          description: string | null;
          parent_id: string | null;
          archived: boolean;
          active_employees: number;
        }>(sql`SELECT d.id, d.name, d.description, d.parent_id, d.archived_at IS NOT NULL AS archived,
            (SELECT count(*)::int FROM hr_employees e WHERE e.department_id = d.id AND e.status <> 'terminated') AS active_employees
          FROM hr_departments d
          WHERE ${req.query.includeArchived} OR d.archived_at IS NULL
          ORDER BY d.archived_at IS NOT NULL, lower(d.name)`);
        return rows.rows.map((x) => ({
          id: x.id,
          name: x.name,
          description: x.description,
          parentId: x.parent_id,
          archived: x.archived,
          activeEmployees: x.active_employees,
        }));
      }),
  );

  async function saveDepartment(req: FastifyRequest, id: string | null, body: UpsertDepartmentRequest) {
    return tenantTx(req, async (tx) => {
      if (body.parentId) {
        await ensureActive(tx, "hr_departments", body.parentId, "Departamento superior");
        if (id) {
          const cyc = await tx.execute<{ hit: boolean }>(sql`
            WITH RECURSIVE up AS (
              SELECT id, parent_id, 1 AS depth FROM hr_departments WHERE id = ${body.parentId}
              UNION ALL
              SELECT d.id, d.parent_id, u.depth + 1 FROM hr_departments d JOIN up u ON d.id = u.parent_id WHERE u.depth < ${MAX_DEPTH}
            ) SELECT EXISTS (SELECT 1 FROM up WHERE id = ${id}) AS hit`);
          if (cyc.rows[0]?.hit) throw badRequest("Um departamento não pode ficar abaixo de si mesmo");
        }
      }
      if (id && body.archived) {
        const n = await tx.execute<{ n: number }>(
          sql`SELECT count(*)::int AS n FROM hr_employees WHERE department_id = ${id} AND status <> 'terminated'`,
        );
        if ((n.rows[0]?.n ?? 0) > 0)
          throw badRequest("Há colaboradores ativos neste departamento; mova-os antes");
      }
      try {
        const res = id
          ? await tx.execute<{ id: string }>(sql`UPDATE hr_departments SET name = ${body.name},
              description = ${body.description ?? null}, parent_id = ${body.parentId ?? null},
              archived_at = CASE WHEN ${body.archived ?? false} THEN coalesce(archived_at, now()) ELSE NULL END
              WHERE id = ${id} RETURNING id`)
          : await tx.execute<{
              id: string;
            }>(sql`INSERT INTO hr_departments (tenant_id, name, description, parent_id)
              VALUES (${req.tenant!.tenantId}, ${body.name}, ${body.description ?? null}, ${body.parentId ?? null})
              RETURNING id`);
        const saved = res.rows[0];
        if (!saved) throw notFound("Departamento");
        await audit(tx, req, {
          action: id ? "hr.department.updated" : "hr.department.created",
          entityType: "hr_department",
          entityId: saved.id,
          metadata: { name: body.name, archived: body.archived ?? false },
        });
        return { id: saved.id };
      } catch (err) {
        mapWriteError(err);
      }
    });
  }

  r.post(
    "/hr/departments",
    { schema: { tags: ["hr"], body: UpsertDepartmentRequest }, preHandler: manage },
    async (req, reply) => reply.status(201).send(await saveDepartment(req, null, req.body)),
  );
  r.put(
    "/hr/departments/:id",
    { schema: { tags: ["hr"], params: Id, body: UpsertDepartmentRequest }, preHandler: manage },
    async (req) => saveDepartment(req, req.params.id, req.body),
  );

  // Cargos -------------------------------------------------------------------
  r.get(
    "/hr/positions",
    {
      schema: { tags: ["hr"], querystring: ListArchived, response: { 200: z.array(Position) } },
      preHandler: read,
    },
    async (req) =>
      tenantTx(req, async (tx) => {
        const rows = await tx.execute<{
          id: string;
          title: string;
          department_id: string | null;
          department_name: string | null;
          level: string | null;
          description: string | null;
          responsibilities: string | null;
          archived: boolean;
          active_employees: number;
        }>(sql`SELECT p.id, p.title, p.department_id, d.name AS department_name, p.level, p.description,
            p.responsibilities, p.archived_at IS NOT NULL AS archived,
            (SELECT count(*)::int FROM hr_employees e WHERE e.position_id = p.id AND e.status <> 'terminated') AS active_employees
          FROM hr_positions p LEFT JOIN hr_departments d ON d.id = p.department_id
          WHERE ${req.query.includeArchived} OR p.archived_at IS NULL
          ORDER BY p.archived_at IS NOT NULL, lower(p.title), p.level NULLS FIRST`);
        return rows.rows.map((x) => ({
          id: x.id,
          title: x.title,
          departmentId: x.department_id,
          departmentName: x.department_name,
          level: x.level,
          description: x.description,
          responsibilities: x.responsibilities,
          archived: x.archived,
          activeEmployees: x.active_employees,
        }));
      }),
  );

  async function savePosition(req: FastifyRequest, id: string | null, body: UpsertPositionRequest) {
    return tenantTx(req, async (tx) => {
      if (body.departmentId) await ensureActive(tx, "hr_departments", body.departmentId, "Departamento");
      if (id && body.archived) {
        const n = await tx.execute<{ n: number }>(
          sql`SELECT count(*)::int AS n FROM hr_employees WHERE position_id = ${id} AND status <> 'terminated'`,
        );
        if ((n.rows[0]?.n ?? 0) > 0) throw badRequest("Há colaboradores ativos neste cargo; mova-os antes");
      }
      try {
        const res = id
          ? await tx.execute<{ id: string }>(sql`UPDATE hr_positions SET title = ${body.title},
              department_id = ${body.departmentId ?? null}, level = ${body.level ?? null},
              description = ${body.description ?? null}, responsibilities = ${body.responsibilities ?? null},
              archived_at = CASE WHEN ${body.archived ?? false} THEN coalesce(archived_at, now()) ELSE NULL END
              WHERE id = ${id} RETURNING id`)
          : await tx.execute<{ id: string }>(sql`INSERT INTO hr_positions
              (tenant_id, title, department_id, level, description, responsibilities)
              VALUES (${req.tenant!.tenantId}, ${body.title}, ${body.departmentId ?? null}, ${body.level ?? null},
                ${body.description ?? null}, ${body.responsibilities ?? null})
              RETURNING id`);
        const saved = res.rows[0];
        if (!saved) throw notFound("Cargo");
        await audit(tx, req, {
          action: id ? "hr.position.updated" : "hr.position.created",
          entityType: "hr_position",
          entityId: saved.id,
          metadata: { title: body.title, archived: body.archived ?? false },
        });
        return { id: saved.id };
      } catch (err) {
        mapWriteError(err);
      }
    });
  }

  r.post(
    "/hr/positions",
    { schema: { tags: ["hr"], body: UpsertPositionRequest }, preHandler: manage },
    async (req, reply) => reply.status(201).send(await savePosition(req, null, req.body)),
  );
  r.put(
    "/hr/positions/:id",
    { schema: { tags: ["hr"], params: Id, body: UpsertPositionRequest }, preHandler: manage },
    async (req) => savePosition(req, req.params.id, req.body),
  );

  // Colaboradores ------------------------------------------------------------
  r.get(
    "/hr/employees",
    {
      schema: { tags: ["hr"], querystring: EmployeeListQuery, response: { 200: EmployeeList } },
      preHandler: read,
    },
    async (req) =>
      tenantTx(req, async (tx) => {
        const q = req.query;
        const where: SQL[] = [sql`true`];
        if (q.q) where.push(sql`(e.full_name ILIKE ${`%${q.q}%`} OR e.email ILIKE ${`%${q.q}%`})`);
        if (q.departmentId) where.push(sql`e.department_id = ${q.departmentId}`);
        if (q.positionId) where.push(sql`e.position_id = ${q.positionId}`);
        if (q.managerId) where.push(sql`e.manager_id = ${q.managerId}`);
        if (q.status) where.push(sql`e.status = ${q.status}`);
        const cond = sql.join(where, sql` AND `);
        const rows = await tx.execute<EmployeeRow & { total: number }>(sql`WITH RECURSIVE ${visCte(req)},
          base AS (${employeeSelect(req)} WHERE ${cond})
          SELECT *, count(*) OVER ()::int AS total FROM base
          ORDER BY status = 'terminated', lower(full_name)
          LIMIT ${q.limit} OFFSET ${q.offset}`);
        return { items: rows.rows.map(toEmployee), total: rows.rows[0]?.total ?? 0 };
      }),
  );

  r.get(
    "/hr/employees/:id",
    { schema: { tags: ["hr"], params: Id, response: { 200: Employee } }, preHandler: read },
    async (req) =>
      tenantTx(req, async (tx) => {
        const e = await getVisible(tx, req, req.params.id);
        // LGPD: registra quem abriu a ficha de outra pessoa.
        if (e.relation !== "self") {
          await audit(tx, req, { action: "hr.employee.viewed", entityType: "hr_employee", entityId: e.id });
        }
        return e;
      }),
  );

  r.post(
    "/hr/employees",
    {
      schema: { tags: ["hr"], body: CreateEmployeeRequest, response: { 201: Employee } },
      preHandler: manage,
    },
    async (req, reply) => {
      const b = req.body;
      const created = await tenantTx(req, async (tx) => {
        const status = b.status ?? "active";
        const terminatedAt = normalizeStatus(status, b.terminatedAt);
        if (b.userId) await ensureUserLinkable(tx, b.userId, null);
        if (b.departmentId) await ensureActive(tx, "hr_departments", b.departmentId, "Departamento");
        if (b.positionId) await ensureActive(tx, "hr_positions", b.positionId, "Cargo");
        if (b.managerId) await ensureManager(tx, null, b.managerId);
        let id: string;
        try {
          const ins = await tx.execute<{ id: string }>(sql`INSERT INTO hr_employees
            (tenant_id, user_id, full_name, email, phone, department_id, position_id, manager_id, hired_at,
             status, employment_type, work_mode, terminated_at)
            VALUES (${req.tenant!.tenantId}, ${b.userId ?? null}, ${b.fullName}, ${b.email ?? null}, ${b.phone ?? null},
              ${b.departmentId ?? null}, ${b.positionId ?? null}, ${b.managerId ?? null}, ${b.hiredAt ?? null}::date,
              ${status}, ${b.employmentType ?? null}, ${b.workMode ?? null}, ${terminatedAt}::date)
            RETURNING id`);
          id = ins.rows[0]!.id;
        } catch (err) {
          mapWriteError(err);
        }
        await addEvent(
          tx,
          req,
          id,
          "created",
          {
            department: await nameOf(tx, "hr_departments", b.departmentId ?? null),
            position: await nameOf(tx, "hr_positions", b.positionId ?? null),
            manager: await nameOf(tx, "hr_employees", b.managerId ?? null),
            status,
          },
          b.hiredAt ?? null,
        );
        if (b.userId) await addEvent(tx, req, id, "user_linked", { userId: b.userId }, b.hiredAt ?? null);
        await audit(tx, req, {
          action: "hr.employee.created",
          entityType: "hr_employee",
          entityId: id,
          metadata: { linkedUser: Boolean(b.userId) },
        });
        return getVisible(tx, req, id);
      });
      return reply.status(201).send(created);
    },
  );

  r.patch(
    "/hr/employees/:id",
    {
      schema: { tags: ["hr"], params: Id, body: UpdateEmployeeRequest, response: { 200: Employee } },
      preHandler: manage,
    },
    async (req) =>
      tenantTx(req, async (tx) => {
        const id = req.params.id;
        const before = await getVisible(tx, req, id);
        const b = req.body;
        const has = (k: keyof typeof b) => Object.prototype.hasOwnProperty.call(b, k) && b[k] !== undefined;

        const status = b.status ?? before.status;
        const terminatedAt = normalizeStatus(
          status,
          has("terminatedAt") ? b.terminatedAt : status === "terminated" ? before.terminatedAt : null,
        );
        if (has("userId") && b.userId && b.userId !== before.userId)
          await ensureUserLinkable(tx, b.userId, id);
        if (has("departmentId") && b.departmentId && b.departmentId !== before.departmentId)
          await ensureActive(tx, "hr_departments", b.departmentId, "Departamento");
        if (has("positionId") && b.positionId && b.positionId !== before.positionId)
          await ensureActive(tx, "hr_positions", b.positionId, "Cargo");
        if (has("managerId") && b.managerId && b.managerId !== before.managerId)
          await ensureManager(tx, id, b.managerId);
        if (status === "terminated" && before.status !== "terminated") {
          const subs = await tx.execute<{ n: number }>(
            sql`SELECT count(*)::int AS n FROM hr_employees WHERE manager_id = ${id} AND status <> 'terminated'`,
          );
          if ((subs.rows[0]?.n ?? 0) > 0)
            throw badRequest(
              "Este colaborador ainda é gestor de pessoas ativas; defina outro gestor para elas antes",
            );
        }

        const next = {
          userId: has("userId") ? (b.userId ?? null) : before.userId,
          fullName: b.fullName ?? before.fullName,
          email: has("email") ? (b.email ?? null) : before.email,
          phone: has("phone") ? (b.phone ?? null) : before.phone,
          departmentId: has("departmentId") ? (b.departmentId ?? null) : before.departmentId,
          positionId: has("positionId") ? (b.positionId ?? null) : before.positionId,
          managerId: has("managerId") ? (b.managerId ?? null) : before.managerId,
          hiredAt: has("hiredAt") ? (b.hiredAt ?? null) : before.hiredAt,
          employmentType: has("employmentType") ? (b.employmentType ?? null) : before.employmentType,
          workMode: has("workMode") ? (b.workMode ?? null) : before.workMode,
        };
        try {
          await tx.execute(sql`UPDATE hr_employees SET user_id = ${next.userId}, full_name = ${next.fullName},
            email = ${next.email}, phone = ${next.phone}, department_id = ${next.departmentId},
            position_id = ${next.positionId}, manager_id = ${next.managerId}, hired_at = ${next.hiredAt}::date,
            status = ${status}, employment_type = ${next.employmentType}, work_mode = ${next.workMode},
            terminated_at = ${terminatedAt}::date
            WHERE id = ${id}`);
        } catch (err) {
          mapWriteError(err);
        }

        const changed: string[] = [];
        if (next.departmentId !== before.departmentId) {
          changed.push("department");
          await addEvent(tx, req, id, "department_changed", {
            from: before.departmentName,
            to: await nameOf(tx, "hr_departments", next.departmentId),
          });
        }
        if (next.positionId !== before.positionId) {
          changed.push("position");
          await addEvent(tx, req, id, "position_changed", {
            from: before.positionTitle,
            to: await nameOf(tx, "hr_positions", next.positionId),
          });
        }
        if (next.managerId !== before.managerId) {
          changed.push("manager");
          await addEvent(tx, req, id, "manager_changed", {
            from: before.managerName,
            to: await nameOf(tx, "hr_employees", next.managerId),
          });
        }
        if (status !== before.status) {
          changed.push("status");
          await addEvent(tx, req, id, "status_changed", { from: before.status, to: status }, terminatedAt);
        }
        if (next.userId !== before.userId) {
          changed.push("user");
          await addEvent(tx, req, id, next.userId ? "user_linked" : "user_unlinked", {
            userId: next.userId ?? before.userId,
          });
        }
        await audit(tx, req, {
          action: "hr.employee.updated",
          entityType: "hr_employee",
          entityId: id,
          // Sem dados pessoais na trilha: só quais campos mudaram.
          metadata: { fields: Object.keys(b), movements: changed },
        });
        return getVisible(tx, req, id);
      }),
  );

  r.get(
    "/hr/employees/:id/timeline",
    { schema: { tags: ["hr"], params: Id, response: { 200: EmployeeTimeline } }, preHandler: read },
    async (req) =>
      tenantTx(req, async (tx) => {
        const e = await getVisible(tx, req, req.params.id);
        const ev = await tx.execute<{
          id: string;
          type: EmployeeEventType;
          details: Record<string, unknown>;
          effective_date: string;
          created_by_name: string | null;
          created_at: string | Date;
        }>(sql`SELECT ev.id, ev.type, ev.details, ev.effective_date::text AS effective_date,
            u.name AS created_by_name, ev.created_at
          FROM hr_employee_events ev LEFT JOIN users u ON u.id = ev.created_by
          WHERE ev.employee_id = ${e.id}
          ORDER BY ev.effective_date DESC, ev.created_at DESC LIMIT 200`);
        const events = ev.rows.map((x) => ({
          id: x.id,
          type: x.type,
          details: x.details,
          effectiveDate: x.effective_date,
          createdByName: x.created_by_name,
          createdAt: iso(x.created_at),
        }));

        // Tarefas existentes do SCI do usuário vinculado (não duplica: só lê action_tasks).
        let tasks: EmployeeTimeline["tasks"] = null;
        if (e.userId && req.tenant!.permissions.has("action_plans.read")) {
          const s = await tx.execute<{ open: number; overdue: number; done30: number }>(sql`SELECT
              count(*) FILTER (WHERE status IN ('pending','in_progress'))::int AS open,
              count(*) FILTER (WHERE status IN ('pending','in_progress') AND due_date < current_date)::int AS overdue,
              count(*) FILTER (WHERE status = 'done' AND completed_at >= now() - interval '30 days')::int AS done30
            FROM action_tasks WHERE owner_user_id = ${e.userId}`);
          const items = await tx.execute<{
            id: string;
            title: string;
            status: "pending" | "in_progress" | "done" | "cancelled";
            priority: "high" | "medium" | "low";
            due_date: string | null;
            customer_name: string | null;
            completed_at: string | Date | null;
          }>(sql`SELECT t.id, t.title, t.status, t.priority, t.due_date::text AS due_date,
              c.name AS customer_name, t.completed_at
            FROM action_tasks t LEFT JOIN customers c ON c.id = t.customer_id
            WHERE t.owner_user_id = ${e.userId}
            ORDER BY t.status IN ('done','cancelled'), t.due_date NULLS LAST, t.created_at DESC
            LIMIT 30`);
          tasks = {
            open: s.rows[0]?.open ?? 0,
            overdue: s.rows[0]?.overdue ?? 0,
            doneLast30d: s.rows[0]?.done30 ?? 0,
            items: items.rows.map((t) => ({
              id: t.id,
              title: t.title,
              status: t.status,
              priority: t.priority,
              dueDate: t.due_date,
              customerName: t.customer_name,
              completedAt: t.completed_at ? iso(t.completed_at) : null,
            })),
          };
        }
        return { events, tasks };
      }),
  );

  r.get(
    "/hr/linkable-users",
    { schema: { tags: ["hr"], response: { 200: z.array(LinkableUser) } }, preHandler: manage },
    async (req) =>
      tenantTx(req, async (tx) => {
        const rows = await tx.execute<{ user_id: string; name: string; email: string }>(sql`
          SELECT u.id AS user_id, u.name, u.email
          FROM tenant_memberships m JOIN users u ON u.id = m.user_id
          WHERE m.tenant_id = app.current_tenant() AND m.status = 'active'
            AND NOT EXISTS (SELECT 1 FROM hr_employees e WHERE e.user_id = m.user_id)
          ORDER BY lower(u.name)`);
        return rows.rows.map((x) => ({ userId: x.user_id, name: x.name, email: x.email }));
      }),
  );

  r.get("/hr/me", { schema: { tags: ["hr"], response: { 200: HrMe } }, preHandler: read }, async (req) =>
    tenantTx(req, async (tx) => {
      const { scope, selfId } = await scopeOf(tx, req);
      const employee = selfId ? await getVisible(tx, req, selfId) : null;
      let teamSize = 0;
      if (selfId) {
        const t = await tx.execute<{ n: number }>(sql`WITH RECURSIVE team AS (
              SELECT id, status, 1 AS depth FROM hr_employees WHERE manager_id = ${selfId}
              UNION ALL
              SELECT e.id, e.status, t.depth + 1 FROM hr_employees e JOIN team t ON e.manager_id = t.id WHERE t.depth < ${MAX_DEPTH}
            ) SELECT count(DISTINCT id)::int AS n FROM team WHERE status <> 'terminated'`);
        teamSize = t.rows[0]?.n ?? 0;
      }
      return { employee, teamSize, scope };
    }),
  );

  // Dashboard RH (somente dados registrados, no escopo de quem consulta) -------
  r.get(
    "/hr/dashboard",
    { schema: { tags: ["hr"], response: { 200: HrDashboard } }, preHandler: read },
    async (req) =>
      tenantTx(req, async (tx) => {
        const { scope } = await scopeOf(tx, req);
        const base = sql`WITH RECURSIVE ${visCte(req)}, emp AS (
          SELECT e.* FROM hr_employees e JOIN vis ON vis.id = e.id)`;
        const k = await tx.execute<{
          headcount: number;
          on_leave: number;
          hires90: number;
          terms12: number;
          hc_start: number;
          avg_tenure: number | null;
          no_manager: number;
          no_user: number;
          no_position: number;
        }>(sql`${base} SELECT
            count(*) FILTER (WHERE status <> 'terminated')::int AS headcount,
            count(*) FILTER (WHERE status = 'on_leave')::int AS on_leave,
            count(*) FILTER (WHERE hired_at > current_date - 90 AND hired_at <= current_date)::int AS hires90,
            count(*) FILTER (WHERE terminated_at > current_date - 365 AND terminated_at <= current_date)::int AS terms12,
            count(*) FILTER (WHERE coalesce(hired_at, created_at::date) <= current_date - 365
              AND (terminated_at IS NULL OR terminated_at > current_date - 365))::int AS hc_start,
            avg((current_date - hired_at) / 30.4375) FILTER (WHERE status <> 'terminated' AND hired_at IS NOT NULL)::float8 AS avg_tenure,
            count(*) FILTER (WHERE status <> 'terminated' AND manager_id IS NULL)::int AS no_manager,
            count(*) FILTER (WHERE status <> 'terminated' AND user_id IS NULL)::int AS no_user,
            count(*) FILTER (WHERE status <> 'terminated' AND position_id IS NULL)::int AS no_position
          FROM emp`);
        const x = k.rows[0]!;
        const avgHc = (x.hc_start + x.headcount) / 2;
        const dept = await tx.execute<{ id: string | null; name: string | null; count: number }>(sql`${base}
          SELECT d.id, d.name, count(*)::int AS count FROM emp LEFT JOIN hr_departments d ON d.id = emp.department_id
          WHERE emp.status <> 'terminated' GROUP BY d.id, d.name ORDER BY count DESC, d.name`);
        const types = await tx.execute<{
          type: HrDashboard["byEmploymentType"][number]["type"];
          count: number;
        }>(
          sql`${base} SELECT employment_type AS type, count(*)::int AS count FROM emp
            WHERE status <> 'terminated' GROUP BY employment_type ORDER BY count DESC`,
        );
        const buckets = await tx.execute<{ label: string; ord: number; count: number }>(sql`${base}
          SELECT label, ord, count(*)::int AS count FROM (
            SELECT CASE
              WHEN hired_at IS NULL THEN 'Sem data de admissão'
              WHEN current_date - hired_at < 183 THEN 'Até 6 meses'
              WHEN current_date - hired_at < 365 THEN '6 a 12 meses'
              WHEN current_date - hired_at < 365 * 3 THEN '1 a 3 anos'
              WHEN current_date - hired_at < 365 * 5 THEN '3 a 5 anos'
              ELSE 'Mais de 5 anos' END AS label,
            CASE
              WHEN hired_at IS NULL THEN 6
              WHEN current_date - hired_at < 183 THEN 1
              WHEN current_date - hired_at < 365 THEN 2
              WHEN current_date - hired_at < 365 * 3 THEN 3
              WHEN current_date - hired_at < 365 * 5 THEN 4
              ELSE 5 END AS ord
            FROM emp WHERE status <> 'terminated') b
          GROUP BY label, ord ORDER BY ord`);
        return {
          scope,
          headcount: x.headcount,
          onLeave: x.on_leave,
          hiresLast90d: x.hires90,
          terminationsLast12m: x.terms12,
          turnover12m: avgHc > 0 ? Math.round((x.terms12 / avgHc) * 10000) / 10000 : null,
          avgTenureMonths: x.avg_tenure === null ? null : Math.round(x.avg_tenure * 10) / 10,
          withoutManager: x.no_manager,
          withoutUser: x.no_user,
          withoutPosition: x.no_position,
          byDepartment: dept.rows.map((d) => ({
            id: d.id,
            name: d.name ?? "Sem departamento",
            count: d.count,
          })),
          byEmploymentType: types.rows,
          tenureBuckets: buckets.rows.map((b) => ({ label: b.label, count: b.count })),
        };
      }),
  );
}
