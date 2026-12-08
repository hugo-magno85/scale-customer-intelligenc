import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDatabase } from "@sci/db";
import { DEMO_SLUG, importNexoraDemo, type DemoResult } from "../src/demo/import-nexora.js";
import { NEXORA_RH, type DemoRow } from "../src/demo/nexora-rh.data.js";
import { client, login, setup, type Ctx } from "./helpers.js";

/**
 * Teste ponta a ponta do módulo RH com a base demonstrativa da Nexora (100 colaboradores):
 * importação, escopo por pessoa, dashboard, ficha, tarefas, movimentações e reimportação.
 */
let ctx: Ctx;
let demo: DemoResult;
const people = NEXORA_RH.COLABORADORES as DemoRow[];
const tasks = NEXORA_RH.TAREFAS_CRM as DemoRow[];
const pdi = NEXORA_RH.PDI as DemoRow[];
const disc = NEXORA_RH.DISC as DemoRow[];
const feedbacks = NEXORA_RH.FEEDBACKS as DemoRow[];
const cookie: Record<string, string> = {};
const as = (who: string) => client(ctx, cookie[who]!, demo.tenantId);

/** Equipe direta e indireta de alguém pela coluna gestor_direto da planilha. */
function teamOf(name: string): string[] {
  const out: string[] = [];
  const walk = (n: string) => {
    for (const p of people.filter((x) => x.gestor_direto === n)) {
      out.push(String(p.nome));
      walk(String(p.nome));
    }
  };
  walk(name);
  return out;
}

beforeAll(async () => {
  ctx = await setup();
  const db = createDatabase(ctx.db.ownerUrl, { max: 2 });
  demo = await importNexoraDemo(db);
  await db.close();
  for (const l of demo.logins) cookie[l.email.split(".")[0]!] = await login(ctx, l.email, l.password);
}, 120_000);

afterAll(async () => {
  await ctx?.close();
});

describe("Base demonstrativa Nexora — importação", () => {
  it("importa a estrutura e as tarefas da planilha sem duplicar usuários", () => {
    expect(demo).toMatchObject({ departments: 8, positions: 33, employees: 100, users: 100 });
    // 80 tarefas da planilha + as tarefas criadas para ações de PDI sem tarefa própria
    expect(demo.tasks).toBeGreaterThanOrEqual(80);
    expect(demo.pendingSheets).toEqual(expect.arrayContaining(["AVALIACOES", "9BOX", "ENPS", "METAS"]));
    expect(demo.pendingSheets).not.toContain("DISC");
    expect(demo).toMatchObject({
      behavioralProfiles: disc.length,
      planActions: pdi.length,
      feedbacks: feedbacks.length,
      trainings: (NEXORA_RH.TREINAMENTOS as DemoRow[]).length,
    });
    expect(demo.notes.join(" ")).toMatch(/DISC/);
  });

  it("recusa reimportar sem --reset e recria com --reset", async () => {
    const db = createDatabase(ctx.db.ownerUrl, { max: 2 });
    let again: DemoResult;
    try {
      await expect(importNexoraDemo(db)).rejects.toThrow(/já existe/);
      again = await importNexoraDemo(db, { reset: true });
    } finally {
      await db.close();
    }
    expect(again.tenantId).toBe(demo.tenantId);
    expect(again.employees).toBe(100);
    demo = again;
    for (const l of demo.logins) cookie[l.email.split(".")[0]!] = await login(ctx, l.email, l.password);
  }, 120_000);

  it("ninguém além das pessoas da apresentação consegue entrar", async () => {
    const r = await ctx.app.inject({
      method: "POST",
      url: "/v1/auth/login",
      headers: { origin: "http://localhost:3000" },
      payload: { email: "mariana.costa@nexora-demo.example", password: "senha-errada-da-demo" },
    });
    expect(r.statusCode).toBe(401);
  });
});

describe("Base demonstrativa Nexora — RH ponta a ponta", () => {
  it("RH vê os 100 colaboradores e o dashboard bate com a planilha", async () => {
    const list = (await as("fernanda").get("/hr/employees?limit=500")).json();
    expect(list.total).toBe(100);
    const d = (await as("fernanda").get("/hr/dashboard")).json();
    const onLeave = people.filter((p) => p.status === "Afastado").length;
    expect(d).toMatchObject({ scope: "all", headcount: 100, onLeave, withoutUser: 0, withoutPosition: 0 });
    expect(d.withoutManager).toBe(people.filter((p) => !p.gestor_direto).length);
    const cs = d.byDepartment.find((x: { name: string }) => x.name === "Customer Success");
    expect(cs.count).toBe(people.filter((p) => p.departamento === "Customer Success").length);
  });

  it("gestora vê exatamente a si e à equipe da planilha", async () => {
    const list = (await as("camila").get("/hr/employees?limit=500")).json();
    const names = list.items.map((e: { fullName: string }) => e.fullName).sort();
    expect(names).toEqual(["Camila Rocha", ...teamOf("Camila Rocha")].sort());
    const me = (await as("camila").get("/hr/me")).json();
    expect(me).toMatchObject({ scope: "team", teamSize: teamOf("Camila Rocha").length });
    const outsider = list.items.length
      ? (await as("fernanda").get("/hr/employees?q=Mariana%20Costa")).json()
      : null;
    expect((await as("camila").get(`/hr/employees/${outsider.items[0].id}`)).statusCode).toBe(404);
  });

  it("colaboradora vê só a própria ficha, com as tarefas dela", async () => {
    const list = (await as("mariana").get("/hr/employees")).json();
    expect(list.items).toHaveLength(1);
    const me = list.items[0];
    expect(me).toMatchObject({ fullName: "Mariana Barbosa", relation: "self", managerName: "Camila Rocha" });
    const tl = (await as("mariana").get(`/hr/employees/${me.id}/timeline`)).json();
    const mine = tasks.filter((t) => t.employee_id === "COL039");
    expect(tl.tasks.items).toHaveLength(mine.length);
    expect(tl.tasks.items[0].title).toBe(mine[0]!.titulo);
    expect((await as("mariana").patch(`/hr/employees/${me.id}`, { fullName: "X" })).statusCode).toBe(403);
  });

  it("tarefas atrasadas da planilha aparecem como atrasadas na ficha", async () => {
    const list = (await as("fernanda").get("/hr/employees?limit=500")).json();
    const today = new Date().toISOString().slice(0, 10);
    let checked = 0;
    for (const p of people.slice(0, 40)) {
      const mine = tasks.filter((t) => t.employee_id === p.employee_id);
      // quem tem PDI ganhou tarefas de desenvolvimento além das da planilha
      if (!mine.length || pdi.some((x) => x.employee_id === p.employee_id)) continue;
      const emp = list.items.find((e: { fullName: string }) => e.fullName === p.nome);
      const tl = (await as("fernanda").get(`/hr/employees/${emp.id}/timeline`)).json();
      const open = mine.filter((t) => t.status !== "Concluída");
      expect(tl.tasks.open).toBe(open.length);
      expect(tl.tasks.overdue).toBe(open.filter((t) => String(t.prazo) < today).length);
      checked++;
    }
    expect(checked).toBeGreaterThan(5);
  });

  it("RH movimenta, desliga e reativa, com histórico e efeito no dashboard", async () => {
    const f = as("fernanda");
    const list = (await f.get("/hr/employees?limit=500")).json();
    const id = (n: string) => list.items.find((e: { fullName: string }) => e.fullName === n).id;
    const mariana = id("Mariana Barbosa");
    const ana = id("Ana Oliveira"); // coordenadora de CS
    const r = await f.patch(`/hr/employees/${mariana}`, { managerId: ana });
    expect(r.json().managerName).toBe("Ana Oliveira");
    // gestor não pode ficar abaixo do próprio subordinado
    expect((await f.patch(`/hr/employees/${id("Camila Rocha")}`, { managerId: mariana })).statusCode).toBe(
      400,
    );
    // Camila continua vendo Mariana (agora indireta, via Ana)
    expect((await as("camila").get(`/hr/employees/${mariana}`)).statusCode).toBe(200);

    const before = (await f.get("/hr/dashboard")).json();
    const term = await f.patch(`/hr/employees/${mariana}`, {
      status: "terminated",
      terminatedAt: new Date().toISOString().slice(0, 10),
    });
    expect(term.statusCode).toBe(200);
    const after = (await f.get("/hr/dashboard")).json();
    expect(after.headcount).toBe(before.headcount - 1);
    expect(after.terminationsLast12m).toBe(before.terminationsLast12m + 1);
    expect(after.turnover12m).toBeGreaterThan(0);
    await f.patch(`/hr/employees/${mariana}`, { status: "active", managerId: id("Camila Rocha") });

    const tl = (await f.get(`/hr/employees/${mariana}/timeline`)).json();
    const types = tl.events.map((e: { type: string }) => e.type);
    expect(types.filter((t: string) => t === "manager_changed")).toHaveLength(2);
    expect(types.filter((t: string) => t === "status_changed")).toHaveLength(2);
  });

  it("estrutura: cria e arquiva departamento e cargo; não arquiva com gente ativa", async () => {
    const f = as("fernanda");
    const depts = (await f.get("/hr/departments")).json();
    expect(depts).toHaveLength(8);
    const cs = depts.find((d: { name: string }) => d.name === "Customer Success");
    expect((await f.put(`/hr/departments/${cs.id}`, { name: cs.name, archived: true })).statusCode).toBe(400);
    const novo = (await f.post("/hr/departments", { name: "People Analytics", parentId: cs.id })).json();
    expect(
      (await f.put(`/hr/departments/${novo.id}`, { name: "People Analytics", archived: true })).statusCode,
    ).toBe(200);
    expect((await f.get("/hr/departments")).json()).toHaveLength(8);
    const pos = (await f.get("/hr/positions")).json();
    expect(pos.find((p: { title: string }) => p.title === "Head de Customer Success").activeEmployees).toBe(
      1,
    );
  });

  it("Etapa 2: perfil comportamental respeita o compartilhamento e recalcula o predominante", async () => {
    const all = (await as("fernanda").get("/hr/behavioral/team")).json();
    expect(all.profiles).toHaveLength(100);
    for (const p of all.profiles) {
      const max = Math.max(p.d, p.i, p.s, p.c);
      const expected = (["D", "I", "S", "C"] as const).filter((f) => p[f.toLowerCase()] === max).join("");
      expect(p.predominant).toBe(expected);
    }
    const team = (await as("camila").get("/hr/behavioral/team")).json();
    expect(team.profiles).toHaveLength(1 + teamOf("Camila Rocha").length);
    // a colaboradora responde, não compartilha: a gestora deixa de ver os percentuais
    const answers = Object.fromEntries(
      Array.from({ length: 24 }, (_, i) => [`q${String(i + 1).padStart(2, "0")}`, i < 6 ? 5 : 2]),
    );
    const r = await as("mariana").post("/hr/behavioral/me", { answers, shareWithManager: false });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ source: "questionnaire", predominant: "D", sharedWithManager: false });
    expect(r.json().d + r.json().i + r.json().s + r.json().c).toBe(100);
    const after = (await as("camila").get("/hr/behavioral/team")).json();
    expect(after.notVisible).toBe(1);
    expect(after.profiles.some((p: { employeeName: string }) => p.employeeName === "Mariana Barbosa")).toBe(
      false,
    );
    const mar = (await as("mariana").get("/hr/employees")).json().items[0];
    const dev = (await as("camila").get(`/hr/employees/${mar.id}/development`)).json();
    expect(dev).toMatchObject({ behavioral: null, behavioralState: "not_shared" });
    // o RH autorizado continua vendo (com auditoria); colaborador não vê o de outros
    expect((await as("fernanda").get(`/hr/employees/${mar.id}/development`)).json().behavioralState).toBe(
      "visible",
    );
    expect((await as("mariana").get("/hr/behavioral/team")).json().profiles).toHaveLength(1);
    // perfis são histórico: não há rota para editar percentuais
    expect((await as("mariana").put("/hr/behavioral/me/share", { shared: true })).statusCode).toBe(200);
    expect((await as("camila").get(`/hr/employees/${mar.id}/development`)).json().behavioralState).toBe(
      "visible",
    );
  });

  it("Etapa 2: PDI só aponta tarefas do próprio colaborador e sincroniza o status", async () => {
    const plans = (await as("fernanda").get("/hr/development-plans")).json();
    expect(plans.flatMap((p: { actions: unknown[] }) => p.actions)).toHaveLength(pdi.length);
    const list = (await as("fernanda").get("/hr/employees?limit=500")).json();
    for (const p of plans) {
      const e = list.items.find((x: { id: string }) => x.id === p.employeeId);
      const tl = (await as("fernanda").get(`/hr/employees/${e.id}/timeline`)).json();
      for (const a of p.actions) {
        expect(a.task).not.toBeNull();
        expect(tl.tasks.items.map((t: { id: string }) => t.id)).toContain(a.task.id);
      }
    }
    // gestora cria PDI e ação para a colaboradora; a ação vira tarefa dela
    const mar = (await as("mariana").get("/hr/employees")).json().items[0];
    expect(
      (await as("mariana").post("/hr/development-plans", { employeeId: mar.id, title: "X" })).statusCode,
    ).toBe(403);
    const plan = (
      await as("camila").post("/hr/development-plans", { employeeId: mar.id, title: "PDI 2027" })
    ).json();
    const withAction = (
      await as("camila").post(`/hr/development-plans/${plan.id}/actions`, {
        objective: "Autonomia em renovações",
        action: "Conduzir duas renovações acompanhada",
        dueDate: "2027-03-01",
      })
    ).json();
    const action = withAction.actions[0];
    expect(action.task).toMatchObject({ status: "pending" });
    const tl = (await as("mariana").get(`/hr/employees/${mar.id}/timeline`)).json();
    expect(tl.tasks.items.map((t: { id: string }) => t.id)).toContain(action.task.id);
    // a própria pessoa atualiza só o andamento
    const upd = await as("mariana").patch(`/hr/development-actions/${action.id}`, {
      progressPct: 50,
      status: "in_progress",
    });
    expect(upd.json().actions[0]).toMatchObject({ progressPct: 50, task: { status: "in_progress" } });
    expect(
      (await as("mariana").patch(`/hr/development-actions/${action.id}`, { action: "Outra" })).statusCode,
    ).toBe(403);
    const done = await as("camila").patch(`/hr/development-actions/${action.id}`, { status: "done" });
    expect(done.json()).toMatchObject({ progressPct: 100, actions: [{ task: { status: "done" } }] });
    // fora do escopo: 404
    const outsider = (await as("fernanda").get("/hr/employees?q=Mariana%20Costa")).json().items[0];
    expect(
      (await as("camila").post("/hr/development-plans", { employeeId: outsider.id, title: "X" })).statusCode,
    ).toBe(404);
  });

  it("Etapa 2: feedback nasce rascunho, só o autor vê e só chega à pessoa ao compartilhar", async () => {
    const mar = (await as("mariana").get("/hr/employees")).json().items[0];
    const before = (await as("mariana").get("/hr/feedbacks")).json().length;
    expect(before).toBe(feedbacks.filter((f) => f.employee_id === "COL039").length);
    const fb = (
      await as("camila").post("/hr/feedbacks", {
        employeeId: mar.id,
        type: "recognition",
        content: "Ótima renovação.",
      })
    ).json();
    expect(fb).toMatchObject({ status: "draft", authorRole: "manager", mine: true });
    expect((await as("mariana").get("/hr/feedbacks")).json()).toHaveLength(before);
    expect(
      (await as("fernanda").get(`/hr/feedbacks?employeeId=${mar.id}`))
        .json()
        .some((f: { id: string }) => f.id === fb.id),
    ).toBe(false);
    expect((await as("mariana").post(`/hr/feedbacks/${fb.id}/share`)).statusCode).toBe(404);
    expect(
      (await as("camila").patch(`/hr/feedbacks/${fb.id}`, { content: "Ótima renovação com o cliente." }))
        .statusCode,
    ).toBe(200);
    const shared = (await as("camila").post(`/hr/feedbacks/${fb.id}/share`)).json();
    expect(shared.status).toBe("shared");
    expect((await as("mariana").get("/hr/feedbacks")).json()).toHaveLength(before + 1);
    // compartilhado não muda nem some
    expect((await as("camila").patch(`/hr/feedbacks/${fb.id}`, { content: "x" })).statusCode).toBe(400);
    expect((await as("camila").del(`/hr/feedbacks/${fb.id}`)).statusCode).toBe(400);
    // colaborador não registra feedback para si
    expect(
      (await as("mariana").post("/hr/feedbacks", { employeeId: mar.id, type: "positive", content: "x" }))
        .statusCode,
    ).toBe(403);
  });

  it("Etapa 2: treinamentos, inscrições e competências por cargo", async () => {
    const trainings = (await as("fernanda").get("/hr/trainings")).json();
    expect(trainings).toHaveLength(7);
    expect(trainings.every((t: { enrolled: number }) => t.enrolled === 0)).toBe(true);
    const mar = (await as("mariana").get("/hr/employees")).json().items[0];
    const en = (
      await as("camila").post(`/hr/trainings/${trainings[0].id}/enrollments`, { employeeIds: [mar.id] })
    ).json();
    expect(en).toHaveLength(1);
    const own = await as("mariana").patch(`/hr/enrollments/${en[0].id}`, { status: "completed" });
    expect(own.json()).toMatchObject({ status: "completed" });
    expect(
      (await as("mariana").patch(`/hr/enrollments/${en[0].id}`, { status: "cancelled" })).statusCode,
    ).toBe(403);
    expect((await as("mariana").post("/hr/trainings", { title: "X" })).statusCode).toBe(403);
    // matriz da planilha aplicada ao cargo da colaboradora
    const dev = (await as("mariana").get(`/hr/employees/${mar.id}/development`)).json();
    const matrix = (NEXORA_RH.MATRIZ_COMPETENCIAS as DemoRow[]).filter((m) => m.cargo === mar.positionTitle);
    expect(dev.expectedCompetencies).toHaveLength(matrix.length);
    expect(
      (await as("camila").put(`/hr/positions/${mar.positionId}/competencies`, { items: [] })).statusCode,
    ).toBe(403);
  });

  it("isolamento: outras empresas não veem a Nexora", async () => {
    const s = client(ctx, await login(ctx, "super@scale.com", "super-senha-segura"));
    const other = (
      await s.post("/platform/tenants", {
        name: "Outra Empresa",
        slug: "outra-empresa-rh",
        admin: { name: "Zé", email: "ze@outra.com", password: "senha-do-ze-segura" },
      })
    ).json().id;
    const z = client(ctx, await login(ctx, "ze@outra.com", "senha-do-ze-segura"), other);
    expect((await z.get("/hr/employees")).json().total).toBe(0);
    expect((await z.get("/hr/dashboard")).json().headcount).toBe(0);
    const zDemo = client(ctx, await login(ctx, "ze@outra.com", "senha-do-ze-segura"), demo.tenantId);
    expect((await zDemo.get("/hr/employees")).statusCode).toBe(403);
    expect((await z.get("/hr/behavioral/team")).json().profiles).toHaveLength(0);
    expect((await z.get("/hr/development-plans")).json()).toHaveLength(0);
    expect((await z.get("/hr/feedbacks")).json()).toHaveLength(0);
    expect((await z.get("/hr/trainings")).json()).toHaveLength(0);
    void DEMO_SLUG;
  });
});
