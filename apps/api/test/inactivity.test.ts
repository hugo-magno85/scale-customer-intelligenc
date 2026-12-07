import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { client, login, setup, type Ctx } from "./helpers.js";

let ctx: Ctx;
let admin = "";
let other = "";
let tenant = "";
let otherTenant = "";
let me = "";
const ids: Record<string, string> = {};
const daysAgo = (n: number) => new Date(Date.now() - n * 86400_000).toISOString();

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

beforeAll(async () => {
  ctx = await setup();
  const s = client(ctx, await login(ctx, "super@scale.com", "super-senha-segura"));
  tenant = (
    await s.post("/platform/tenants", {
      name: "Inativ Co",
      slug: "inativ-co",
      admin: { name: "Ana", email: "ana@inativ.com", password: "senha-da-ana-segura" },
    })
  ).json().id;
  otherTenant = (
    await s.post("/platform/tenants", {
      name: "Outra Inativ",
      slug: "outra-inativ",
      admin: { name: "Bia", email: "bia@inativ2.com", password: "senha-da-bia-segura" },
    })
  ).json().id;
  admin = await login(ctx, "ana@inativ.com", "senha-da-ana-segura");
  other = await login(ctx, "bia@inativ2.com", "senha-da-bia-segura");
  const a = client(ctx, admin, tenant);
  me = (await a.get("/auth/me")).json().id;
  ids.acme = (await a.post("/customers", { name: "ACME", mrrCents: 500000, ownerUserId: me })).json().id;
  ids.beta = (await a.post("/customers", { name: "Beta", mrrCents: 300000 })).json().id;
  ids.gama = (
    await a.post("/customers", {
      name: "Gama",
      relationshipStartedAt: daysAgo(100).slice(0, 10),
    })
  ).json().id;
  ids.delta = (await a.post("/customers", { name: "Delta" })).json().id;
  ids.churned = (await a.post("/customers", { name: "Saiu" })).json().id;
  await a.patch(`/customers/${ids.churned}`, { status: "churned" });
  // ACME: reunião há 5 dias (e uma reunião só preparada, que não conta como contato)
  await seed(
    `INSERT INTO meetings (tenant_id, owner_user_id, platform, customer_id, status, consent_confirmed_at, consent_method, started_at)
     VALUES ($1,$2,'google_meet',$3,'analyzed', now(), 'verbal_announcement', now() - interval '5 days'),
            ($1,$2,'zoom',$3,'preparing', NULL, NULL, NULL)`,
    [tenant, me, ids.acme],
  );
});
afterAll(async () => ctx?.close());

describe("último contato e inatividade", () => {
  it("registra contato manual e recusa data futura", async () => {
    const a = client(ctx, admin, tenant);
    const r = await a.post(`/customers/${ids.beta}/touchpoints`, {
      channel: "whatsapp",
      occurredAt: daysAgo(40),
      note: "Checagem mensal",
    });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ channel: "whatsapp", note: "Checagem mensal", createdByName: "Ana" });
    const fut = await a.post(`/customers/${ids.beta}/touchpoints`, {
      channel: "call",
      occurredAt: new Date(Date.now() + 3 * 86400_000).toISOString(),
    });
    expect(fut.statusCode).toBe(400);
    const list = (await a.get(`/customers/${ids.beta}/touchpoints`)).json();
    expect(list).toHaveLength(1);
  });

  it("último contato vem da reunião ou do contato registrado mais recente", async () => {
    const a = client(ctx, admin, tenant);
    const acme = (await a.get(`/customers/${ids.acme}/last-contact`)).json();
    expect(acme).toMatchObject({
      lastContactSource: "meeting",
      lastContactChannel: "google_meet",
      daysInactive: 5,
      neverContacted: false,
      overGoal: false,
      goalDays: 30,
    });
    const beta = (await a.get(`/customers/${ids.beta}/last-contact`)).json();
    expect(beta).toMatchObject({ lastContactSource: "touchpoint", daysInactive: 40, overGoal: true });
    const gama = (await a.get(`/customers/${ids.gama}/last-contact`)).json();
    expect(gama).toMatchObject({
      lastContactAt: null,
      neverContacted: true,
      daysInactive: 100,
      overGoal: true,
    });
    // O cliente também traz o último contato
    expect((await a.get(`/customers/${ids.acme}`)).json().lastContactAt).not.toBeNull();
    expect((await a.get(`/customers/${ids.delta}`)).json().lastContactAt).toBeNull();
  });

  it("painel: média de inatividade da carteira ativa com meta de 30 dias", async () => {
    const r = (await client(ctx, admin, tenant).get("/reports/inactivity")).json();
    // Ativos: ACME 5, Beta 40, Gama 100 (nunca), Delta 0 (nunca, cadastrado hoje). "Saiu" fica fora.
    expect(r.activeCustomers).toBe(4);
    expect(r.goalDays).toBe(30);
    expect(r.contacted).toBe(2);
    expect(r.neverContacted).toBe(2);
    expect(r.avgDaysInactive).toBe(36.3);
    expect(r.medianDaysInactive).toBe(22.5);
    expect(r.overGoal).toBe(2);
    expect(r.withinGoal).toBe(2);
    expect(r.overGoalShare).toBe(0.5);
    expect(r.overGoalMrrCents).toBe(300000);
    expect(r.customers.map((c: { name: string }) => c.name)).toEqual(["Gama", "Beta", "ACME", "Delta"]);
    expect(r.buckets.map((b: { customers: number }) => b.customers)).toEqual([2, 0, 1, 0, 1]);
    expect(r.series).toHaveLength(6);
    expect(r.series.at(-1)).toMatchObject({ avgDaysInactive: 36.3, overGoal: 2 });
    const mine = r.byOwner.find((o: { ownerUserId: string | null }) => o.ownerUserId === me);
    expect(mine).toMatchObject({ customers: 1, avgDaysInactive: 5, overGoal: 0 });
    // Filtro por responsável
    const f = (await client(ctx, admin, tenant).get(`/reports/inactivity?ownerUserId=${me}`)).json();
    expect(f.activeCustomers).toBe(1);
  });

  it("a meta vem das configurações do tenant", async () => {
    const a = client(ctx, admin, tenant);
    const cur = (await a.get("/settings/health")).json();
    expect((await a.put("/settings/health", { ...cur, contactGoalDays: 3 })).statusCode).toBe(200);
    const r = (await a.get("/reports/inactivity")).json();
    expect(r.goalDays).toBe(3);
    expect(r.overGoal).toBe(3);
    await a.put("/settings/health", { ...cur, contactGoalDays: 30 });
  });

  it("contato novo tira o cliente de acima da meta; apagar devolve", async () => {
    const a = client(ctx, admin, tenant);
    const t = (await a.post(`/customers/${ids.gama}/touchpoints`, { channel: "call" })).json();
    expect((await a.get(`/customers/${ids.gama}/last-contact`)).json()).toMatchObject({
      daysInactive: 0,
      overGoal: false,
    });
    expect((await a.del(`/customers/${ids.gama}/touchpoints/${t.id}`)).statusCode).toBe(204);
    expect((await a.get(`/customers/${ids.gama}/last-contact`)).json().neverContacted).toBe(true);
  });

  it("outra empresa não vê nem registra contatos", async () => {
    const b = client(ctx, other, otherTenant);
    expect((await b.get(`/customers/${ids.beta}/touchpoints`)).statusCode).toBe(404);
    expect((await b.get(`/customers/${ids.beta}/last-contact`)).statusCode).toBe(404);
    expect((await b.post(`/customers/${ids.beta}/touchpoints`, { channel: "call" })).statusCode).toBe(404);
    const r = (await b.get("/reports/inactivity")).json();
    expect(r.activeCustomers).toBe(0);
    expect(r.avgDaysInactive).toBeNull();
    expect(r.customers).toEqual([]);
  });
});
