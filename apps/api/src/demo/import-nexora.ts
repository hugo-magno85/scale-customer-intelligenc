import { randomBytes, randomUUID } from "node:crypto";
import { sql, tenantMemberships, tenants, type Database, type Tx } from "@sci/db";
import { hashPassword } from "@sci/security";
import { predominantOf } from "@sci/contracts";
import { createDefaultRoles, switchTenant } from "../lib/tenant-setup.js";
import { NEXORA_RH, type DemoRow } from "./nexora-rh.data.js";

/**
 * Cria a empresa de demonstração "Nexora Tecnologia" a partir da base sintética de RH.
 * Uso exclusivo em homologação/desenvolvimento (a CLI recusa produção).
 *
 * Importa o que o SCI já suporta:
 * - Etapa 1: departamentos, cargos, 100 colaboradores com usuário vinculado, hierarquia e as
 *   tarefas em `action_tasks`;
 * - Etapa 2: competências e matriz por cargo, perfil comportamental (DISC), PDI (ações viram
 *   tarefas), feedbacks e catálogo de treinamentos;
 * - Etapa 3: ciclo de avaliação, avaliações, 9Box e metas.
 * As demais abas (clima, eNPS, onboarding) ficam na base e são
 * carregadas quando a etapa correspondente existir. Inconsistências da base são tratadas de
 * forma explícita e devolvidas em `notes` (nada é inventado).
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
  competencies: number;
  behavioralProfiles: number;
  plans: number;
  planActions: number;
  feedbacks: number;
  trainings: number;
  reviews: number;
  ninebox: number;
  goals: number;
  notes: string[];
  logins: DemoLogin[];
  pendingSheets: string[];
}

/**
 * Limpa o conteúdo da empresa de demonstração (RH, tarefas, vínculos e papéis) e devolve o id dela.
 * O registro da empresa é mantido: por política, empresas não são apagadas nem pelo dono do schema.
 */
async function wipeExisting(tx: Tx, id: string) {
  await switchTenant(tx, id);
  for (const t of [
    "hr_goals",
    "hr_ninebox_placements",
    "hr_reviews",
    "hr_review_cycles",
    "task_time_entries",
    "hr_training_enrollments",
    "hr_trainings",
    "hr_feedbacks",
    "hr_development_actions",
    "hr_development_plans",
    "hr_behavioral_profiles",
    "hr_position_competencies",
    "hr_competencies",
  ]) {
    await tx.execute(sql`DELETE FROM ${sql.identifier(t)} WHERE tenant_id = ${id}`);
  }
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
    const taskRef = new Map<string, { id: string; employee: string; pdi: boolean }>();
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
      const ins = await tx.execute<{ id: string }>(sql`INSERT INTO action_tasks
          (tenant_id, title, description, owner_user_id, due_date, priority, status, created_at, completed_at)
        VALUES (${tenantId}, ${String(k.titulo)}, ${desc}, ${owner}, ${str(k.prazo)}::date,
          ${PRIORITY[String(k.prioridade)] ?? "medium"}, ${status}, coalesce(${str(k.data_criacao)}::timestamptz, now()),
          -- a base não traz a data de conclusão: usa o prazo como referência
          ${status === "done" ? str(k.prazo) : null}::timestamptz)
        RETURNING id`);
      taskRef.set(String(k.task_id), {
        id: ins.rows[0]!.id,
        employee: String(k.employee_id),
        pdi: String(k.vinculo_rh) === "PDI",
      });
      tasks++;
    }

    // ---------------------------------------------------------------------------------
    // Etapa 2 — desenvolvimento
    // ---------------------------------------------------------------------------------
    const notes: string[] = [];

    // Competências: as da matriz por cargo + as citadas em PDI, feedbacks e treinamentos.
    const compId = new Map<string, string>();
    const compType = new Map<string, "technical" | "behavioral">();
    for (const m of rows("MATRIZ_COMPETENCIAS")) {
      compType.set(String(m.competencia), String(m.tipo) === "Técnica" ? "technical" : "behavioral");
    }
    const extra = new Set<string>();
    for (const [sheet, col] of [
      ["PDI", "competencia"],
      ["FEEDBACKS", "competencia"],
      ["TREINAMENTOS", "competencia"],
    ] as const) {
      for (const r of rows(sheet)) {
        const c = str(r[col]);
        if (c && !compType.has(c)) extra.add(c);
      }
    }
    for (const [name, type] of compType) {
      const r = await tx.execute<{ id: string }>(sql`INSERT INTO hr_competencies (tenant_id, name, type)
        VALUES (${tenantId}, ${name}, ${type}) RETURNING id`);
      compId.set(name, r.rows[0]!.id);
    }
    for (const name of extra) {
      // Fora da matriz: a base não diz o tipo. Fica como comportamental e registrado na descrição.
      const r = await tx.execute<{
        id: string;
      }>(sql`INSERT INTO hr_competencies (tenant_id, name, type, description)
        VALUES (${tenantId}, ${name}, 'behavioral',
          'Citada em PDI, feedback ou treinamento da base; não consta da matriz por cargo (tipo a confirmar).')
        RETURNING id`);
      compId.set(name, r.rows[0]!.id);
    }
    if (extra.size)
      notes.push(`Competências fora da matriz, criadas como comportamentais: ${[...extra].join(", ")}.`);

    // Matriz por cargo (o mesmo título de cargo vale em todos os departamentos em que existe).
    let matrix = 0;
    for (const m of rows("MATRIZ_COMPETENCIAS")) {
      for (const [key, positionId] of posId) {
        if (key.split("|")[1] !== String(m.cargo)) continue;
        await tx.execute(sql`INSERT INTO hr_position_competencies (tenant_id, position_id, competency_id, expected_level)
          VALUES (${tenantId}, ${positionId}, ${compId.get(String(m.competencia))!}, ${Number(m.nivel_esperado_1a5)})
          ON CONFLICT DO NOTHING`);
        matrix++;
      }
    }

    // Perfil comportamental: o predominante é recalculado pelos percentuais (a coluna da base diverge).
    let behavioralProfiles = 0;
    let divergent = 0;
    for (const d of rows("DISC")) {
      const emp = empId.get(String(d.employee_id));
      if (!emp) continue;
      const pct = { D: Number(d.D_pct), I: Number(d.I_pct), S: Number(d.S_pct), C: Number(d.C_pct) };
      const predominant = predominantOf(pct);
      if (predominant !== String(d.predominante)) divergent++;
      await tx.execute(sql`INSERT INTO hr_behavioral_profiles
          (tenant_id, employee_id, source, d_pct, i_pct, s_pct, c_pct, predominant, shared_with_manager, assessed_at)
        VALUES (${tenantId}, ${emp}, 'imported', ${pct.D}, ${pct.I}, ${pct.S}, ${pct.C}, ${predominant},
          true, ${str(d.data_avaliacao)}::date)`);
      behavioralProfiles++;
    }
    if (divergent) {
      notes.push(
        `DISC: em ${divergent} de ${behavioralProfiles} linhas a coluna "predominante" não bate com os percentuais; ` +
          `o SCI usa o fator de maior percentual (empates aparecem com as duas letras). ` +
          `Na demonstração os perfis ficam compartilhados com o gestor; no uso real o padrão é não compartilhar.`,
      );
    }

    // PDI: um plano por colaborador; cada linha vira uma ação ligada a uma tarefa do colaborador.
    const ACTION: Record<string, "not_started" | "in_progress" | "done"> = {
      "Não iniciado": "not_started",
      "Em andamento": "in_progress",
      Concluído: "done",
    };
    const TASK_OF: Record<string, "pending" | "in_progress" | "done"> = {
      not_started: "pending",
      in_progress: "in_progress",
      done: "done",
    };
    const usedTasks = new Set<string>();
    const planOf = new Map<string, string>();
    let planActions = 0;
    let relinked = 0;
    let created = 0;
    const pdiRows = rows("PDI");
    for (const p of pdiRows) {
      const code = String(p.employee_id);
      const emp = empId.get(code);
      if (!emp) continue;
      let plan = planOf.get(code);
      if (!plan) {
        const mine = pdiRows.filter((x) => String(x.employee_id) === code);
        const allDone = mine.every((x) => ACTION[String(x.status)] === "done");
        const r = await tx.execute<{
          id: string;
        }>(sql`INSERT INTO hr_development_plans (tenant_id, employee_id, title, status, created_at)
          VALUES (${tenantId}, ${emp}, 'PDI 2026–2027', ${allDone ? "completed" : "active"}, '2026-10-01')
          RETURNING id`);
        plan = r.rows[0]!.id;
        planOf.set(code, plan);
      }
      const status = ACTION[String(p.status)] ?? "not_started";
      const progress = status === "done" ? 100 : Math.max(0, Math.min(100, Number(p.progresso_pct) || 0));
      // 1) a tarefa citada, se for do próprio colaborador; 2) uma tarefa dele marcada como PDI; 3) nova tarefa.
      const ref = taskRef.get(String(p.tarefa_crm_id));
      let taskId: string | null = null;
      if (ref && ref.employee === code && !usedTasks.has(ref.id)) taskId = ref.id;
      if (!taskId) {
        const own = [...taskRef.values()].find((t) => t.employee === code && t.pdi && !usedTasks.has(t.id));
        if (own) {
          taskId = own.id;
          relinked++;
        }
      }
      if (!taskId) {
        const t = await tx.execute<{ id: string }>(sql`INSERT INTO action_tasks
            (tenant_id, title, description, owner_user_id, due_date, priority, status, completed_at)
          VALUES (${tenantId}, ${`PDI: ${String(p.acao)}`.slice(0, 300)},
            ${`Objetivo: ${p.objetivo} · Indicador: ${p.indicador_sucesso} · Ref. ${p.pdi_id} (base demonstrativa)`},
            ${userOf.get(code)!}, ${str(p.prazo)}::date, 'medium', ${TASK_OF[status]},
            ${status === "done" ? str(p.prazo) : null}::timestamptz)
          RETURNING id`);
        taskId = t.rows[0]!.id;
        created++;
        tasks++;
      }
      usedTasks.add(taskId);
      await tx.execute(sql`INSERT INTO hr_development_actions
          (tenant_id, plan_id, competency_id, objective, action, responsible, success_indicator, due_date, status,
           progress_pct, task_id)
        VALUES (${tenantId}, ${plan}, ${compId.get(String(p.competencia)) ?? null}, ${String(p.objetivo)},
          ${String(p.acao)}, ${str(p.responsavel)}, ${str(p.indicador_sucesso)}, ${str(p.prazo)}::date, ${status},
          ${progress}, ${taskId})`);
      planActions++;
    }
    const mismatched = pdiRows.filter((p) => {
      const ref = taskRef.get(String(p.tarefa_crm_id));
      return !ref || ref.employee !== String(p.employee_id);
    }).length;
    if (mismatched) {
      notes.push(
        `PDI: ${mismatched} de ${pdiRows.length} linhas apontam para tarefa de outra pessoa. ` +
          `${relinked} foram ligadas a uma tarefa do próprio colaborador marcada como PDI e ${created} ganharam tarefa nova.`,
      );
    }

    // Feedbacks: já registrados na base, entram como compartilhados. Feedback de par fica sem autor
    // identificado (a base não diz quem é o par); o de gestor é atribuído ao gestor direto.
    const managerUserOf = new Map<string, string>();
    for (const e of people) {
      const m = str(e.gestor_direto);
      const mgr = m ? people.find((x) => String(x.nome) === m) : undefined;
      if (mgr) managerUserOf.set(String(e.employee_id), userOf.get(String(mgr.employee_id))!);
    }
    const FB_TYPE: Record<string, "recognition" | "constructive" | "positive"> = {
      Reconhecimento: "recognition",
      Construtivo: "constructive",
      Positivo: "positive",
    };
    let feedbacks = 0;
    for (const f of rows("FEEDBACKS")) {
      const code = String(f.employee_id);
      const emp = empId.get(code);
      if (!emp) continue;
      const byManager = String(f.remetente) === "Gestor direto";
      await tx.execute(sql`INSERT INTO hr_feedbacks
          (tenant_id, employee_id, author_user_id, author_role, type, competency_id, content, agreed_action,
           status, given_at, shared_at)
        VALUES (${tenantId}, ${emp}, ${byManager ? (managerUserOf.get(code) ?? null) : null},
          ${byManager ? "manager" : "peer"}, ${FB_TYPE[String(f.tipo)] ?? "positive"},
          ${compId.get(String(f.competencia)) ?? null}, ${String(f.feedback)}, ${str(f.acao_combinada)},
          'shared', ${str(f.data)}::date, ${str(f.data)}::timestamptz)`);
      feedbacks++;
    }

    // Treinamentos: só o catálogo (a base não traz inscrições; nenhuma é inventada).
    let trainings = 0;
    for (const t of rows("TREINAMENTOS")) {
      await tx.execute(sql`INSERT INTO hr_trainings (tenant_id, title, category, competency_id, format, hours, audience, status)
        VALUES (${tenantId}, ${String(t.titulo)}, ${str(t.categoria)}, ${compId.get(String(t.competencia)) ?? null},
          ${str(t.formato)}, ${t.carga_horaria_h === null ? null : Number(t.carga_horaria_h)}, ${str(t.publico)},
          ${String(t.status) === "Disponível" ? "available" : "archived"})`);
      trainings++;
    }
    notes.push("Treinamentos: a base traz só o catálogo, sem inscrições; nenhuma inscrição foi criada.");

    // ---------------------------------------------------------------------------------
    // Etapa 3 — desempenho
    // ---------------------------------------------------------------------------------
    const reviewRows = rows("AVALIACOES");
    const cycleName = String(reviewRows[0]?.ciclo ?? "2026 - 2º semestre");
    const pendingReviews = reviewRows.filter((a) => String(a.status) !== "Concluída").length;
    const cyc = await tx.execute<{
      id: string;
    }>(sql`INSERT INTO hr_review_cycles (tenant_id, name, starts_on, ends_on, status)
      VALUES (${tenantId}, ${cycleName}, '2026-07-01', '2026-12-31', ${pendingReviews ? "open" : "closed"})
      RETURNING id`);
    const cycleId = cyc.rows[0]!.id;
    let reviews = 0;
    for (const a of reviewRows) {
      const emp = empId.get(String(a.employee_id));
      if (!emp) continue;
      const done = String(a.status) === "Concluída";
      const reviewer = str(a.avaliador) ? byName.get(String(a.avaliador)) : undefined;
      const reviewerUser = reviewer
        ? userOf.get(String(people.find((p) => String(p.nome) === String(a.avaliador))?.employee_id))
        : undefined;
      if (done) {
        await tx.execute(sql`INSERT INTO hr_reviews
            (tenant_id, cycle_id, employee_id, status, self_score, self_submitted_at, manager_score,
             highlight_competency_id, develop_competency_id, summary, reviewer_user_id, completed_at)
          VALUES (${tenantId}, ${cycleId}, ${emp}, 'completed', ${Number(a.autoavaliacao_1a5)}, '2026-11-15',
            ${Number(a.gestor_1a5)}, ${compId.get(String(a.competencia_destaque)) ?? null},
            ${compId.get(String(a.competencia_desenvolver)) ?? null}, ${String(a.resumo)},
            ${reviewerUser ?? null}, '2026-11-30')`);
      } else {
        // Pendente: a autoavaliação foi enviada; a avaliação do gestor ainda não foi concluída.
        await tx.execute(sql`INSERT INTO hr_reviews
            (tenant_id, cycle_id, employee_id, status, self_score, self_submitted_at)
          VALUES (${tenantId}, ${cycleId}, ${emp}, 'self_done', ${Number(a.autoavaliacao_1a5)}, '2026-11-15')`);
      }
      reviews++;
    }
    if (pendingReviews) {
      notes.push(
        `Avaliações: ${pendingReviews} de ${reviewRows.length} estão "Pendente" na base. Entram com a autoavaliação ` +
          `enviada e aguardando o gestor; a nota do gestor que a planilha traz para elas não é gravada como avaliação ` +
          `concluída (ela aparece só como desempenho na 9Box, que é outra aba). O ciclo fica aberto.`,
      );
    }
    const withoutReview = people.length - reviewRows.length;
    if (withoutReview > 0) {
      notes.push(
        `Avaliações: ${withoutReview} pessoas não têm avaliação na base; nenhuma avaliação foi criada para elas.`,
      );
    }

    // 9Box: posição importada (desempenho × potencial) com as faixas do SCI.
    const band = (v: number) => (v < 3 ? "Baixo" : v < 4 ? "Médio" : "Alto");
    let ninebox = 0;
    let quadrantMismatch = 0;
    for (const b of rows("9BOX")) {
      const emp = empId.get(String(b.employee_id));
      if (!emp) continue;
      const perf = Number(b.desempenho_1a5);
      const pot = Number(b.potencial_1a5);
      if (`Desempenho ${band(perf)} / Potencial ${band(pot)}` !== String(b.quadrante_demo))
        quadrantMismatch++;
      await tx.execute(sql`INSERT INTO hr_ninebox_placements
          (tenant_id, employee_id, cycle_id, performance, potential, notes, source, placed_at)
        VALUES (${tenantId}, ${emp}, ${cycleId}, ${perf}, ${pot},
          ${str(b.acao_recomendada) ? `Encaminhamento da base: ${b.acao_recomendada}` : null}, 'imported', '2026-11-30')`);
      ninebox++;
    }
    notes.push(
      quadrantMismatch
        ? `9Box: ${quadrantMismatch} posições têm quadrante diferente do calculado pelas faixas do SCI; vale o cálculo.`
        : "9Box: os quadrantes da base batem com as faixas do SCI (abaixo de 3 baixo, de 3 a 3,9 médio, 4 ou mais alto).",
    );

    // Metas: a base traz metas normalizadas (meta = 100) e o realizado na mesma escala.
    let goals = 0;
    let attainmentMismatch = 0;
    for (const g of rows("METAS")) {
      const emp = empId.get(String(g.employee_id));
      if (!emp) continue;
      const target = Number(g.meta);
      const actual = g.realizado === null ? null : Number(g.realizado);
      if (actual !== null && Math.round((actual / target) * 100) !== Number(g.atingimento_pct))
        attainmentMismatch++;
      await tx.execute(sql`INSERT INTO hr_goals (tenant_id, employee_id, period, indicator, target, actual, created_at)
        VALUES (${tenantId}, ${emp}, ${String(g.periodo)}, ${String(g.indicador)}, ${target}, ${actual}, '2026-10-01')`);
      goals++;
    }
    notes.push(
      `Metas: a base traz todas as metas normalizadas em 100 (inclusive as em R$), então o realizado é lido como ` +
        `índice de atingimento.${attainmentMismatch ? ` ${attainmentMismatch} linhas têm atingimento diferente de realizado ÷ meta; vale o cálculo.` : ""}`,
    );

    await tx.execute(sql`INSERT INTO audit_logs (tenant_id, action, entity_type, entity_id, metadata)
      VALUES (${tenantId}, 'demo.imported', 'tenant', ${tenantId},
        ${JSON.stringify({ base: "nexora-rh", employees: people.length, tasks, matrix, planActions, feedbacks })}::jsonb)`);

    const imported = new Set([
      "leiaMe",
      "EMPRESA",
      "DEPARTAMENTOS",
      "CARGOS",
      "COLABORADORES",
      "TAREFAS_CRM",
      "MATRIZ_COMPETENCIAS",
      "DISC",
      "PDI",
      "FEEDBACKS",
      "TREINAMENTOS",
      "AVALIACOES",
      "9BOX",
      "METAS",
    ]);
    return {
      tenantId,
      departments: deptId.size,
      positions: posId.size,
      employees: people.length,
      users: userOf.size,
      tasks,
      competencies: compId.size,
      behavioralProfiles,
      plans: planOf.size,
      planActions,
      feedbacks,
      trainings,
      reviews,
      ninebox,
      goals,
      notes,
      logins,
      pendingSheets: Object.keys(NEXORA_RH).filter((s) => !imported.has(s)),
    };
  });
}
