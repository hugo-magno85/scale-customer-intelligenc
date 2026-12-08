import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { client, login, setup, type Ctx } from "./helpers.js";

let ctx: Ctx;
let tenant = "";
let otherTenant = "";
const cookie: Record<string, string> = {};
const user: Record<string, string> = {};
const emp: Record<string, string> = {};
let deptVendas = "";
let deptCs = "";
let posAnalista = "";

const daysAgo = (n: number) => new Date(Date.now() - n * 86400_000).toISOString().slice(0, 10);

async function seed(sqlText: string, params: unknown[]) {
  const c = new pg.Client({ connectionString: ctx.db.ownerUrl });
  await c.connect();
  await c.query("BEGIN");
  await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenant]);
  const r = await c.query(sqlText, params);
  await c.query("COMMIT");
  await c.end();
  return r.rows;
}

const as = (who: string, t = tenant) => client(ctx, cookie[who]!, t);

beforeAll(async () => {
  ctx = await setup();
  const s = client(ctx, await login(ctx, "super@scale.com", "super-senha-segura"));
  tenant = (
    await s.post("/platform/tenants", {
      name: "Pessoas Co",
      slug: "pessoas-co",
      admin: { name: "Ana RH", email: "ana@pessoas.com", password: "senha-da-ana-segura" },
    })
  ).json().id;
  otherTenant = (
    await s.post("/platform/tenants", {
      name: "Outra Pessoas",
      slug: "outra-pessoas",
      admin: { name: "Bia", email: "bia@outra.com", password: "senha-da-bia-segura" },
    })
  ).json().id;
  cookie.ana = await login(ctx, "ana@pessoas.com", "senha-da-ana-segura");
  cookie.bia = await login(ctx, "bia@outra.com", "senha-da-bia-segura");
  user.ana = (await as("ana").get("/auth/me")).json().id;
  user.bia = (await client(ctx, cookie.bia, otherTenant).get("/auth/me")).json().id;

  const roles = (await as("ana").get("/roles")).json() as { id: string; systemKey: string | null }[];
  const role = (k: string) => roles.find((r) => r.systemKey === k)!.id;
  for (const [key, name, roleKey] of [
    ["gil", "Gil Gestor", "manager"],
    ["leo", "Leo Líder", "cs"],
    ["cau", "Cau Colaborador", "cs"],
    ["rui", "Rui Outro", "analyst"],
  ] as const) {
    const m = await as("ana").post("/members", {
      name,
      email: `${key}@pessoas.com`,
      password: `senha-do-${key}-segura`,
      roleId: role(roleKey),
    });
    expect(m.statusCode).toBe(201);
    user[key] = m.json().userId;
    cookie[key] = await login(ctx, `${key}@pessoas.com`, `senha-do-${key}-segura`);
  }
});

afterAll(async () => {
  await ctx?.close();
});

describe("RH — estrutura e colaboradores", () => {
  it("cria departamentos e cargos e impede nome repetido", async () => {
    const a = as("ana");
    const v = await a.post("/hr/departments", { name: "Vendas" });
    expect(v.statusCode).toBe(201);
    deptVendas = v.json().id;
    deptCs = (await a.post("/hr/departments", { name: "Customer Success", parentId: deptVendas })).json().id;
    expect((await a.post("/hr/departments", { name: "vendas" })).statusCode).toBe(409);
    // ciclo: Vendas abaixo de CS (que está abaixo de Vendas)
    expect(
      (await a.put(`/hr/departments/${deptVendas}`, { name: "Vendas", parentId: deptCs })).statusCode,
    ).toBe(400);
    const p = await a.post("/hr/positions", {
      title: "Analista de CS",
      level: "Pleno",
      departmentId: deptCs,
    });
    expect(p.statusCode).toBe(201);
    posAnalista = p.json().id;
    const list = (await a.get("/hr/positions")).json();
    expect(list[0]).toMatchObject({ title: "Analista de CS", departmentName: "Customer Success" });
  });

  it("cadastra colaboradores vinculados aos usuários existentes, sem duplicar", async () => {
    const a = as("ana");
    const linkable = (await a.get("/hr/linkable-users")).json() as { userId: string }[];
    expect(linkable.map((l) => l.userId)).toEqual(expect.arrayContaining([user.gil, user.leo, user.cau]));

    const gil = await a.post("/hr/employees", {
      userId: user.gil,
      fullName: "Gil Gestor",
      email: "gil@pessoas.com",
      departmentId: deptVendas,
      hiredAt: daysAgo(800),
      employmentType: "clt",
    });
    expect(gil.statusCode).toBe(201);
    emp.gil = gil.json().id;
    emp.leo = (
      await a.post("/hr/employees", {
        userId: user.leo,
        fullName: "Leo Líder",
        departmentId: deptCs,
        managerId: emp.gil,
        hiredAt: daysAgo(400),
        employmentType: "clt",
      })
    ).json().id;
    const cau = await a.post("/hr/employees", {
      userId: user.cau,
      fullName: "Cau Colaborador",
      departmentId: deptCs,
      positionId: posAnalista,
      managerId: emp.leo,
      hiredAt: daysAgo(30),
      employmentType: "pj",
    });
    expect(cau.statusCode).toBe(201);
    emp.cau = cau.json().id;
    expect(cau.json()).toMatchObject({
      managerName: "Leo Líder",
      positionTitle: "Analista de CS",
      relation: "hr",
    });
    emp.rui = (
      await a.post("/hr/employees", { userId: user.rui, fullName: "Rui Outro", hiredAt: daysAgo(100) })
    ).json().id;
    emp.semUser = (
      await a.post("/hr/employees", { fullName: "Sem Usuário", departmentId: deptVendas })
    ).json().id;

    // mesmo usuário em duas fichas → conflito
    expect((await a.post("/hr/employees", { userId: user.cau, fullName: "Duplicado" })).statusCode).toBe(409);
    // usuário de outra empresa não pode ser vinculado
    expect((await a.post("/hr/employees", { userId: user.bia, fullName: "Bia" })).statusCode).toBe(400);
    // linkable não lista mais quem já tem ficha
    const after = (await a.get("/hr/linkable-users")).json() as { userId: string }[];
    expect(after.map((l) => l.userId)).not.toContain(user.cau);
  });

  it("impede ciclo de gestores e desligamento de quem ainda gere pessoas", async () => {
    const a = as("ana");
    const cyc = await a.patch(`/hr/employees/${emp.gil}`, { managerId: emp.cau });
    expect(cyc.statusCode).toBe(400);
    expect((await a.patch(`/hr/employees/${emp.cau}`, { managerId: emp.cau })).statusCode).toBe(400);
    const term = await a.patch(`/hr/employees/${emp.leo}`, {
      status: "terminated",
      terminatedAt: daysAgo(1),
    });
    expect(term.statusCode).toBe(400);
    // desligado exige data
    expect((await a.patch(`/hr/employees/${emp.rui}`, { status: "terminated" })).statusCode).toBe(400);
  });

  it("registra movimentações no histórico e audita", async () => {
    const a = as("ana");
    const r = await a.patch(`/hr/employees/${emp.cau}`, { departmentId: deptVendas });
    expect(r.statusCode).toBe(200);
    expect(r.json().departmentName).toBe("Vendas");
    await a.patch(`/hr/employees/${emp.cau}`, { departmentId: deptCs });
    const tl = (await a.get(`/hr/employees/${emp.cau}/timeline`)).json();
    const types = tl.events.map((e: { type: string }) => e.type);
    expect(types).toEqual(expect.arrayContaining(["created", "user_linked", "department_changed"]));
    const moved = tl.events.find(
      (e: { type: string; details: { to: string } }) =>
        e.type === "department_changed" && e.details.to === "Vendas",
    );
    expect(moved.details).toMatchObject({ from: "Customer Success", to: "Vendas" });
    const audit = await seed(
      "SELECT action FROM audit_logs WHERE tenant_id = $1 AND entity_id = $2 ORDER BY created_at",
      [tenant, emp.cau],
    );
    expect(audit.map((x) => x.action)).toEqual(
      expect.arrayContaining(["hr.employee.created", "hr.employee.updated"]),
    );
  });

  it("mostra as tarefas existentes do usuário vinculado, sem duplicá-las", async () => {
    await seed(
      `INSERT INTO action_tasks (tenant_id, title, owner_user_id, status, priority, due_date) VALUES
       ($1, 'Ligar para ACME', $2, 'pending', 'high', current_date - 2),
       ($1, 'Enviar proposta', $2, 'done', 'medium', current_date - 5)`,
      [tenant, user.cau],
    );
    await seed("UPDATE action_tasks SET completed_at = now() WHERE title = 'Enviar proposta'", []);
    const tl = (await as("ana").get(`/hr/employees/${emp.cau}/timeline`)).json();
    expect(tl.tasks).toMatchObject({ open: 1, overdue: 1, doneLast30d: 1 });
    expect(tl.tasks.items).toHaveLength(2);
    const count = await seed("SELECT count(*)::int AS n FROM action_tasks WHERE tenant_id = $1", [tenant]);
    expect(count[0].n).toBe(2);
  });
});

describe("RH — escopo de acesso (LGPD)", () => {
  it("gestor vê a si e à equipe direta e indireta, e nada além", async () => {
    const list = (await as("gil").get("/hr/employees")).json();
    const names = list.items.map((e: { fullName: string }) => e.fullName).sort();
    expect(names).toEqual(["Cau Colaborador", "Gil Gestor", "Leo Líder"]);
    expect(list.items.find((e: { fullName: string }) => e.fullName === "Gil Gestor").relation).toBe("self");
    expect((await as("gil").get(`/hr/employees/${emp.rui}`)).statusCode).toBe(404);
    const me = (await as("gil").get("/hr/me")).json();
    expect(me).toMatchObject({ scope: "team", teamSize: 2 });
  });

  it("colaborador vê só a própria ficha e não altera registros", async () => {
    const c = as("cau");
    const list = (await c.get("/hr/employees")).json();
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ id: emp.cau, relation: "self" });
    expect((await c.get(`/hr/employees/${emp.leo}`)).statusCode).toBe(404);
    expect((await c.get(`/hr/employees/${emp.leo}/timeline`)).statusCode).toBe(404);
    expect((await c.patch(`/hr/employees/${emp.cau}`, { fullName: "Outro nome" })).statusCode).toBe(403);
    expect((await c.post("/hr/departments", { name: "X" })).statusCode).toBe(403);
    expect((await c.get("/hr/linkable-users")).statusCode).toBe(403);
    expect((await c.get("/hr/me")).json()).toMatchObject({ scope: "self", teamSize: 0 });
  });

  it("dashboard respeita o escopo de quem consulta", async () => {
    const all = (await as("ana").get("/hr/dashboard")).json();
    expect(all).toMatchObject({ scope: "all", headcount: 5, withoutUser: 1, hiresLast90d: 1 });
    const team = (await as("gil").get("/hr/dashboard")).json();
    expect(team).toMatchObject({ scope: "team", headcount: 3 });
    const self = (await as("cau").get("/hr/dashboard")).json();
    expect(self).toMatchObject({ scope: "self", headcount: 1 });
  });

  it("registra quem abriu a ficha de outra pessoa", async () => {
    await as("gil").get(`/hr/employees/${emp.cau}`);
    const rows = await seed(
      "SELECT actor_user_id FROM audit_logs WHERE action = 'hr.employee.viewed' AND entity_id = $1",
      [emp.cau],
    );
    expect(rows.map((r) => r.actor_user_id)).toContain(user.gil);
  });

  it("outra empresa não enxerga nada", async () => {
    const b = client(ctx, cookie.bia!, otherTenant);
    expect((await b.get("/hr/employees")).json().items).toHaveLength(0);
    expect((await b.get(`/hr/employees/${emp.cau}`)).statusCode).toBe(404);
    expect((await b.get("/hr/departments")).json()).toHaveLength(0);
    expect((await b.patch(`/hr/employees/${emp.cau}`, { fullName: "Invasão" })).statusCode).toBe(404);
    // header de tenant alheio
    expect((await client(ctx, cookie.bia!, tenant).get("/hr/employees")).statusCode).toBe(403);
  });

  it("desliga e conta no turnover", async () => {
    const a = as("ana");
    const r = await a.patch(`/hr/employees/${emp.rui}`, { status: "terminated", terminatedAt: daysAgo(2) });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ status: "terminated", terminatedAt: daysAgo(2) });
    const d = (await a.get("/hr/dashboard")).json();
    expect(d.headcount).toBe(4);
    expect(d.terminationsLast12m).toBe(1);
    expect(d.turnover12m).toBeGreaterThan(0);
    // voltar a ativo limpa a data
    const back = (await a.patch(`/hr/employees/${emp.rui}`, { status: "active" })).json();
    expect(back.terminatedAt).toBeNull();
  });
});
