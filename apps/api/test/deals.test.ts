import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { client, login, setup, type Ctx } from "./helpers.js";

let ctx: Ctx;
let tenant = "";
let otherTenant = "";
let admin = "";
let analyst = "";
let csUser = "";
let other = "";
let customerId = "";
let otherCustomerId = "";

beforeAll(async () => {
  ctx = await setup();
  const s = client(ctx, await login(ctx, "super@scale.com", "super-senha-segura"));
  tenant = (
    await s.post("/platform/tenants", {
      name: "Funil Co",
      slug: "funil-co",
      admin: { name: "Ana", email: "ana@funil.com", password: "senha-da-ana-segura" },
    })
  ).json().id;
  otherTenant = (
    await s.post("/platform/tenants", {
      name: "Outra",
      slug: "outra-funil",
      admin: { name: "Bia", email: "bia@funil2.com", password: "senha-da-bia-segura" },
    })
  ).json().id;
  admin = await login(ctx, "ana@funil.com", "senha-da-ana-segura");
  other = await login(ctx, "bia@funil2.com", "senha-da-bia-segura");
  const a = client(ctx, admin, tenant);
  const roles = (await a.get("/roles")).json();
  await a.post("/members", {
    name: "Ivo Analista",
    email: "ivo@funil.com",
    password: "senha-do-ivo-segura",
    roleId: roles.find((r: { systemKey: string }) => r.systemKey === "analyst").id,
  });
  analyst = await login(ctx, "ivo@funil.com", "senha-do-ivo-segura");
  await a.post("/members", {
    name: "Cris CS",
    email: "cris@funil.com",
    password: "senha-da-cris-segura",
    roleId: roles.find((r: { systemKey: string }) => r.systemKey === "cs").id,
  });
  csUser = await login(ctx, "cris@funil.com", "senha-da-cris-segura");
  customerId = (await a.post("/customers", { name: "ACME Ltda" })).json().id;
  otherCustomerId = (
    await client(ctx, other, otherTenant).post("/customers", { name: "Cliente da Outra" })
  ).json().id;
});
afterAll(async () => ctx.close());

describe("funil de negócios (kanban)", () => {
  let pipelineId = "";
  let stages: { id: string; kind: string; name: string }[] = [];
  let dealId = "";

  it("cria o funil com etapas de andamento, ganho e perdido", async () => {
    const a = client(ctx, admin, tenant);
    const r = await a.post("/pipelines", {
      name: "Renovação",
      stages: [
        { name: "Diagnóstico" },
        { name: "Proposta" },
        { name: "Renovado", kind: "won" },
        { name: "Cancelou", kind: "lost" },
      ],
    });
    expect(r.statusCode).toBe(201);
    pipelineId = r.json().id;
    stages = r.json().stages;
    expect(stages.map((s) => s.kind)).toEqual(["open", "open", "won", "lost"]);
    expect((await a.get("/pipelines")).json()).toHaveLength(1);
  });

  it("colaborador (CS) não cria funil nem altera etapas, mas vê o quadro", async () => {
    const c = client(ctx, csUser, tenant);
    expect((await c.post("/pipelines", { name: "Do CS", stages: [{ name: "A" }] })).statusCode).toBe(403);
    expect((await c.post(`/pipelines/${pipelineId}/stages`, { name: "Nova" })).statusCode).toBe(403);
    expect((await c.patch(`/pipeline-stages/${stages[0]!.id}`, { name: "X" })).statusCode).toBe(403);
    // ver e trabalhar os negócios continua liberado
    expect((await c.get(`/pipelines/${pipelineId}/board`)).statusCode).toBe(200);
  });

  it("card nasce ligado à empresa da carteira e aparece no quadro e no cliente", async () => {
    const a = client(ctx, admin, tenant);
    const r = await a.post("/deals", {
      pipelineId,
      stageId: stages[0]!.id,
      customerId,
      title: "Renovação 2027",
      amountCents: 1200000,
      expectedCloseDate: "2027-03-31",
    });
    expect(r.statusCode).toBe(201);
    dealId = r.json().id;
    expect(r.json()).toMatchObject({ customerName: "ACME Ltda", status: "open", ownerName: "Ana" });
    const board = (await a.get(`/pipelines/${pipelineId}/board`)).json();
    expect(board.deals.map((d: { id: string }) => d.id)).toEqual([dealId]);
    expect((await a.get(`/pipelines/${pipelineId}/board?q=acme`)).json().deals).toHaveLength(1);
    expect((await a.get(`/pipelines/${pipelineId}/board?q=xyz`)).json().deals).toHaveLength(0);
    expect((await a.get(`/customers/${customerId}/deals`)).json()[0].id).toBe(dealId);
  });

  it("card traz a nota das calls do cliente (última e anterior)", async () => {
    const a = client(ctx, admin, tenant);
    const before = (await a.get(`/pipelines/${pipelineId}/board`)).json().deals[0];
    expect(before).toMatchObject({ customerScore: null, customerScorePrev: null, customerCalls: 0 });
    const c = new pg.Client({ connectionString: ctx.db.ownerUrl });
    await c.connect();
    await c.query("BEGIN");
    await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenant]);
    for (const [score, cls, ago] of [
      [62, "attention", "2 days"],
      [81, "healthy", "1 hour"],
    ] as const)
      await c.query(
        `INSERT INTO customer_health_snapshots (tenant_id, customer_id, score, classification, weights, created_at)
         VALUES ($1, $2, $3, $4, '{}', now() - $5::interval)`,
        [tenant, customerId, score, cls, ago],
      );
    await c.query("COMMIT");
    await c.end();
    const d = (await a.get(`/pipelines/${pipelineId}/board`)).json().deals[0];
    expect(d).toMatchObject({ customerHealth: "healthy", customerScore: 81, customerScorePrev: 62 });
    expect((await a.get(`/deals/${d.id}`)).json().customerScore).toBe(81);
  });

  it("mover para etapa de ganho fecha o negócio e registra no histórico", async () => {
    const a = client(ctx, admin, tenant);
    const r = await a.post(`/deals/${dealId}/move`, { stageId: stages[2]!.id, position: 10 });
    expect(r.statusCode).toBe(200);
    expect(r.json().status).toBe("won");
    expect(r.json().closedAt).not.toBeNull();
    const back = (await a.post(`/deals/${dealId}/move`, { stageId: stages[1]!.id, position: 5 })).json();
    expect(back.status).toBe("open");
    expect(back.closedAt).toBeNull();
    await a.post(`/deals/${dealId}/comments`, { text: "Cliente pediu desconto de 5%" });
    const d = (await a.get(`/deals/${dealId}`)).json();
    const types = d.events.map((e: { type: string }) => e.type);
    expect(types).toEqual(["comment", "moved", "moved", "created"]);
    expect(d.events[1].data).toMatchObject({ fromName: "Renovado", toName: "Proposta" });
  });

  it("não aceita etapa de outro funil nem cliente de outro tenant", async () => {
    const a = client(ctx, admin, tenant);
    const p2 = (await a.post("/pipelines", { name: "Expansão", stages: [{ name: "Ideia" }] })).json();
    expect(
      (await a.post(`/deals/${dealId}/move`, { stageId: p2.stages[0].id, position: 1 })).statusCode,
    ).toBe(400);
    expect(
      (
        await a.post("/deals", {
          pipelineId,
          stageId: stages[0]!.id,
          customerId: otherCustomerId,
          title: "Invasão",
        })
      ).statusCode,
    ).toBe(400);
  });

  it("etapa com negócios não pode ser arquivada; arquivar o negócio tira do quadro", async () => {
    const a = client(ctx, admin, tenant);
    expect((await a.patch(`/pipeline-stages/${stages[1]!.id}`, { archived: true })).statusCode).toBe(409);
    const ar = (await a.post(`/deals/${dealId}/archive`, { archived: true })).json();
    expect(ar.archived).toBe(true);
    expect((await a.get(`/pipelines/${pipelineId}/board`)).json().deals).toHaveLength(0);
    expect((await a.patch(`/pipeline-stages/${stages[1]!.id}`, { archived: true })).statusCode).toBe(200);
  });

  it("analista só lê; outro tenant não vê nada", async () => {
    const an = client(ctx, analyst, tenant);
    expect((await an.get(`/pipelines/${pipelineId}/board`)).statusCode).toBe(200);
    expect((await an.post("/pipelines", { name: "X", stages: [{ name: "A" }] })).statusCode).toBe(403);
    expect((await an.patch(`/deals/${dealId}`, { title: "Mudou" })).statusCode).toBe(403);
    const o = client(ctx, other, otherTenant);
    expect((await o.get("/pipelines")).json()).toEqual([]);
    expect((await o.get(`/pipelines/${pipelineId}/board`)).statusCode).toBe(404);
    expect((await o.get(`/deals/${dealId}`)).statusCode).toBe(404);
    expect((await o.patch(`/deals/${dealId}`, { title: "Invadiu" })).statusCode).toBe(404);
  });
});
