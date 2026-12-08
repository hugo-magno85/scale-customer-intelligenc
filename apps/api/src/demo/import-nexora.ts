import { randomBytes, randomUUID } from "node:crypto";
import { sql, tenantMemberships, tenants, type Database, type Tx } from "@sci/db";
import { hashPassword } from "@sci/security";
import { createDefaultRoles, switchTenant } from "../lib/tenant-setup.js";
import { NEXORA_RH, type DemoRow } from "./nexora-rh.data.js";

/**
 * Cria a empresa de demonstração "Nexora Tecnologia" a partir da base sintética de RH.
 * Uso exclusivo em homologação/desenvolvimento (a CLI recusa produção).
 *
 * Importa o que o SCI já suporta (Etapa 1 do RH + tarefas existentes): departamentos, cargos,
 * 100 colaboradores com usuário vinculado, hierarquia e as tarefas em `action_tasks`.
 * As demais abas (DISC, PDI, avaliações, 9Box, feedbacks, clima, eNPS, metas, treinamentos,
 * competências, onboarding) ficam na base e são carregadas quando a etapa correspondente existir.
 */

export const DEMO_SLUG = "nexora-demo";
export const DEMO_NAME = "Nexora Tecnologia (demonstração)";
/** Domínio reservado (.example, RFC 2606): nenhum e-mail da demonstração é entregável. */
export const DEMO_DOMAIN = "nexora-demo.example";

/** Pessoas com login para a apresentação: RH (admin), um gestor e uma colaboradora da equipe dele. */
export const DEMO_PERSONAS = [
  { employeeId: "COL008", role: "tenant_admin", label: "RH (administradora)" },
  { employeeId: "COL003", role: "manager", label: "Gestora (Head de Customer Success)" },
  { employeeId: "COL039", role: "cs", label: "Colaboradora (CSM na equipe da Camila)" },
] as const;

const rows = (sheet: string) => NEXORA_RH[sheet] as DemoRow[];
const str = (v: unknown) => (v === null || v === undefined ? null : String(v).trim() || null);

export function demoEmail(nome: string) {
  const local = nome
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ".")
    .replace(/^\.|\.$/g, "");
  return `${local}@${DEMO_DOMAIN}`;
}

const PRIORITY: Record<string, "high" | "medium" | "low"> = { Alta: "high", Média: "medium", Baixa: "low" };
const TASK_STATUS: Record<string, "pending" | "in_progress" | "done"> = {
  Pendente: "pending",
  Atrasada: "pending", // "atrasada" é derivado do prazo vencido
  "Em andamento": "in_progress",
  Concluída: "done",
};
const EMP_STATUS: Record<string, "active" | "on_leave"> = { Ativo: "active", Afastado: "on_leave" };

export interface DemoLogin {
  name: string;
  email: string;
  password: string;
  label: string;
}

export interface DemoResult {
  tenantId: string;
  departments: number;
  positions: number;
  employees: number;
  users: number;
  tasks: number;
  logins: DemoLogin[];
  pendingSheets: string[];
}

/**
 * Limpa o conteúdo da empresa de demonstração (RH, tarefas, vínculos e papéis) e devolve o id dela.
 * O registro da empresa é mantido: por política, empresas não são apagadas nem pelo dono do schema.
 */
async function wipeExisting(tx: Tx, id: string) {
  await switchTenant(tx, id);
  await tx.execute(sql`DELETE FROM action_tasks WHERE tenant_id = ${id}`);
  await tx.execute(sql`UPDATE hr_employees SET manager_id = NULL WHERE tenant_id = ${id}`);
  await tx.execute(sql`DELETE FROM hr_employee_events WHERE tenant_id = ${id}`);
  await tx.execute(sql`DELETE FROM hr_employees WHERE tenant_id = ${id}`);
  await tx.execute(sql`DELETE FROM hr_positions WHERE tenant_id = ${id}`);
  await tx.execute(sql`UPDATE hr_departments SET parent_id = NULL WHERE tenant_id = ${id}`);
  await tx.execute(sql`DELETE FROM hr_departments WHERE tenant_id = ${id}`);
  await tx.execute(sql`DELETE FROM tenant_memberships WHERE tenant_id = ${id}`);
  await tx.execute(sql`DELETE FROM roles WHERE tenant_id = ${id}`);
  // Usuários da demonstração que não pertencem a nenhuma outra empresa.
  await tx.execute(sql`DELETE FROM users u WHERE u.email LIKE ${`%@${DEMO_DOMAIN}`}
    AND NOT EXISTS (SELECT 1 FROM tenant_memberships m WHERE m.user_id = u.id)`);
}

export async function importNexoraDemo(
  db: Database,
  opts: { reset?: boolean; extraAdminEmail?: string | null } = {},
): Promise<DemoResult> {
  // Senha inutilizável (aleatória, nunca exibida) para quem não tem login na apresentação.
  const lockedHash = await hashPassword(randomBytes(32).toString("base64url"));
  const logins: DemoLogin[] = [];
  const personaHash = new Map<string, string>();
  for (const p of DEMO_PERSONAS) {
    const password = `demo-${randomBytes(9).toString("base64url")}`;
    personaHash.set(p.employeeId, await hashPassword(password));
    const emp = rows("COLABORADORES").find((e) => e.employee_id === p.employeeId)!;
    logins.push({ name: String(emp.nome), email: demoEmail(String(emp.nome)), password, label: p.label });
  }

  return db.withContext({ tenantId: null, userId: null, isPlatformAdmin: true }, async (tx) => {
    const exists = await tx.execute<{ id: string }>(sql`SELECT id FROM tenants WHERE slug = ${DEMO_SLUG}`);
    let tenantId = exists.rows[0]?.id;
    if (tenantId) {
      if (!opts.reset) throw new Error(`a empresa ${DEMO_SLUG} já existe; use --reset para recriar`);
      await wipeExisting(tx, tenantId);
    } else {
      const [t] = await tx.insert(tenants).values({ name: DEMO_NAME, slug: DEMO_SLUG }).returning();
      tenantId = t!.id;
    }
    await switchTenant(tx, tenantId);
    const roleIds = await createDefaultRoles(tx, tenantId);

    // Departamentos
    const deptId = new Map<string, string>();
    for (const d of rows("DEPARTAMENTOS")) {
      const r = await tx.execute<{ id: string }>(sql`INSERT INTO hr_departments (tenant_id, name, description)
        VALUES (${tenantId}, ${str(d.departamento)}, ${`Meta de quadro: ${d.headcount_meta} pessoas (base demonstrativa)`})
        RETURNING id`);
      deptId.set(String(d.departamento), r.rows[0]!.id);
    }

    // Cargos (competências-chave ficam na descrição até a Etapa 2 trazer a matriz de competências)
    const posId = new Map<string, string>();
    for (const p of rows("CARGOS")) {
      const r = await tx.execute<{ id: string }>(sql`INSERT INTO hr_positions
          (tenant_id, title, department_id, level, description)
        VALUES (${tenantId}, ${str(p.cargo)}, ${deptId.get(String(p.departamento)) ?? null}, ${str(p.senioridade)},
          ${`Competências-chave: ${p.competencias_chave ?? "—"}. Ordem hierárquica: ${p.ordem_hierarquica}.`})
        RETURNING id`);
      posId.set(`${p.departamento}|${p.cargo}`, r.rows[0]!.id);
    }

    // Usuários e vínculos (um usuário por colaborador, sem duplicar)
    const people = rows("COLABORADORES");
    const managers = new Set(people.map((e) => str(e.gestor_direto)).filter(Boolean));
    const userOf = new Map<string, string>();
    for (const e of people) {
      const code = String(e.employee_id);
      const persona = DEMO_PERSONAS.find((p) => p.employeeId === code);
      const role = persona?.role ?? (managers.has(String(e.nome)) ? "manager" : "cs");
      const id = randomUUID();
      await tx.execute(sql`INSERT INTO users (id, email, name, password_hash)
        VALUES (${id}, ${demoEmail(String(e.nome))}, ${String(e.nome)}, ${personaHash.get(code) ?? lockedHash})`);
      await tx.insert(tenantMemberships).values({ tenantId, userId: id, roleId: roleIds[role] });
      userOf.set(code, id);
    }
    if (opts.extraAdminEmail) {
      const u = await tx.execute<{ id: string }>(
        sql`SELECT id FROM app.auth_find_user_by_email(${opts.extraAdminEmail})`,
      );
      if (!u.rows[0]) throw new Error(`usuário ${opts.extraAdminEmail} não existe na plataforma`);
      await tx
        .insert(tenantMemberships)
        .values({ tenantId, userId: u.rows[0].id, roleId: roleIds.tenant_admin });
    }

    // Colaboradores (primeiro sem gestor, depois a hierarquia pelo nome do gestor direto)
    const empId = new Map<string, string>();
    const byName = new Map<string, string>();
    for (const e of people) {
      const code = String(e.employee_id);
      const r = await tx.execute<{ id: string }>(sql`INSERT INTO hr_employees
          (tenant_id, user_id, full_name, email, department_id, position_id, hired_at, status)
        VALUES (${tenantId}, ${userOf.get(code)!}, ${String(e.nome)}, ${demoEmail(String(e.nome))},
          ${deptId.get(String(e.departamento)) ?? null}, ${posId.get(`${e.departamento}|${e.cargo}`) ?? null},
          ${str(e.data_admissao)}::date, ${EMP_STATUS[String(e.status)] ?? "active"})
        RETURNING id`);
      const id = r.rows[0]!.id;
      empId.set(code, id);
      byName.set(String(e.nome), id);
      await tx.execute(sql`INSERT INTO hr_employee_events (tenant_id, employee_id, type, details, effective_date)
        VALUES (${tenantId}, ${id}, 'created', ${JSON.stringify({
          department: str(e.departamento),
          position: str(e.cargo),
          manager: str(e.gestor_direto),
          status: EMP_STATUS[String(e.status)] ?? "active",
          source: "base demonstrativa",
        })}::jsonb, coalesce(${str(e.data_admissao)}::date, current_date))`);
      await tx.execute(sql`INSERT INTO hr_employee_events (tenant_id, employee_id, type, details, effective_date)
        VALUES (${tenantId}, ${id}, 'user_linked', '{}'::jsonb, coalesce(${str(e.data_admissao)}::date, current_date))`);
    }
    for (const e of people) {
      const m = str(e.gestor_direto);
      if (!m) continue;
      const managerId = byName.get(m);
      if (!managerId) throw new Error(`gestor "${m}" de ${e.nome} não está na base`);
      await tx.execute(
        sql`UPDATE hr_employees SET manager_id = ${managerId} WHERE id = ${empId.get(String(e.employee_id))!}`,
      );
    }

    // Tarefas no módulo de tarefas existente (action_tasks), atribuídas ao usuário do colaborador
    let tasks = 0;
    for (const k of rows("TAREFAS_CRM")) {
      const owner = userOf.get(String(k.employee_id));
      if (!owner) continue;
      const status = TASK_STATUS[String(k.status)] ?? "pending";
      const desc = [
        `Origem: ${k.origem}`,
        k.vinculo_rh && k.vinculo_rh !== "Nenhum" ? `Vínculo RH: ${k.vinculo_rh}` : null,
        k.negocio_crm_id ? `Negócio no CRM: ${k.negocio_crm_id}` : null,
        `Ref. ${k.task_id} (base demonstrativa)`,
      ]
        .filter(Boolean)
        .join(" · ");
      await tx.execute(sql`INSERT INTO action_tasks
          (tenant_id, title, description, owner_user_id, due_date, priority, status, created_at, completed_at)
        VALUES (${tenantId}, ${String(k.titulo)}, ${desc}, ${owner}, ${str(k.prazo)}::date,
          ${PRIORITY[String(k.prioridade)] ?? "medium"}, ${status}, coalesce(${str(k.data_criacao)}::timestamptz, now()),
          -- a base não traz a data de conclusão: usa o prazo como referência
          ${status === "done" ? str(k.prazo) : null}::timestamptz)`);
      tasks++;
    }

    await tx.execute(sql`INSERT INTO audit_logs (tenant_id, action, entity_type, entity_id, metadata)
      VALUES (${tenantId}, 'demo.imported', 'tenant', ${tenantId},
        ${JSON.stringify({ base: "nexora-rh", employees: people.length, tasks })}::jsonb)`);

    const imported = new Set([
      "leiaMe",
      "EMPRESA",
      "DEPARTAMENTOS",
      "CARGOS",
      "COLABORADORES",
      "TAREFAS_CRM",
    ]);
    return {
      tenantId,
      departments: deptId.size,
      positions: posId.size,
      employees: people.length,
      users: userOf.size,
      tasks,
      logins,
      pendingSheets: Object.keys(NEXORA_RH).filter((s) => !imported.has(s)),
    };
  });
}
