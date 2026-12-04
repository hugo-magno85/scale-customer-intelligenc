import { randomBytes } from "node:crypto";
import type { BitrixDeal, BitrixPipelineReader } from "@sci/crm-hub";
import { applyDealEvent, syncPipelineCustomers } from "@sci/jobs";
import { keyringFromEnvOrNull } from "@sci/security";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { client, login, setup, type Ctx } from "./helpers.js";

process.env.SCI_ENCRYPTION_KEYS = `k1:${randomBytes(32).toString("base64")}`;
process.env.SCI_ENCRYPTION_ACTIVE_KEY = "k1";

let ctx: Ctx;
let tenant = "";
let other = "";
let connId = "";
let anaId = "";
let a: ReturnType<typeof client>;

const deal = (
  id: string,
  companyId: string | null,
  ownerId: string | null,
  pipelineId = "3",
): BitrixDeal => ({
  id,
  title: `Negócio ${id}`,
  companyId,
  ownerId,
  stage: `C${pipelineId}:NEW`,
  pipelineId,
  closed: false,
  url: `https://acme.bitrix24.com.br/crm/deal/details/${id}/`,
  amountCents: Number(id) * 1000,
  closeDate: "2027-01-31",
});

/** Bitrix24 simulado: funil 3 com negócios (mais recentes primeiro), empresas e usuários. */
const bitrix = {
  pages: [
    [deal("50", "7", "1"), deal("49", "8", "2"), deal("48", null, "1")],
    [deal("40", "7", "2"), deal("39", "9", null)],
  ] as BitrixDeal[][],
  companies: new Map([
    ["7", "Padaria Central"],
    ["8", "ACME Ltda"],
    ["9", "Loja Azul"],
  ]),
  users: new Map([
    ["1", { name: "Ana Bitrix", email: "ANA@pub.com" }],
    ["2", { name: "Bruno", email: "bruno@fora.com" }],
  ]),
  extra: new Map<string, BitrixDeal>(),
};
const reader = (): BitrixPipelineReader => ({
  listPipelines: async () => [{ id: "3", name: "Carteira CS", isDefault: false }],
  listStages: async () => [
    { id: "C3:NEW", name: "Novo", sort: 10, color: null, kind: "open" },
    { id: "C3:PREPARATION", name: "Proposta", sort: 20, color: "#ffaa00", kind: "open" },
    { id: "C3:WON", name: "Renovado", sort: 30, color: null, kind: "won" },
    { id: "C3:LOSE", name: "Cancelou", sort: 40, color: null, kind: "lost" },
  ],
  async *listPipelineDeals() {
    for (const p of bitrix.pages) yield p;
  },
  getDeal: async (id) => bitrix.extra.get(id) ?? bitrix.pages.flat().find((d) => d.id === id) ?? null,
  getCompanies: async (ids) =>
    new Map(
      ids
        .filter((i) => bitrix.companies.has(i))
        .map((i) => [
          i,
          {
            id: i,
            name: bitrix.companies.get(i)!,
            url: `https://acme.bitrix24.com.br/crm/company/details/${i}/`,
          },
        ]),
    ),
  getUsers: async (ids) =>
    new Map(
      ids
        .filter((i) => bitrix.users.has(i))
        .map((i) => [
          i,
          { id: i, name: bitrix.users.get(i)!.name, email: bitrix.users.get(i)!.email.toLowerCase() },
        ]),
    ),
});

/** Consulta como dono do banco, no contexto do tenant (RLS forçado também vale para o dono). */
async function owner<T = Record<string, unknown>>(text: string, params: unknown[] = [], t = tenant) {
  const c = new pg.Client({ connectionString: ctx.db.ownerUrl });
  await c.connect();
  await c.query("BEGIN");
  await c.query("SELECT set_config('app.tenant_id', $1, true)", [t]);
  const r = await c.query(text, params);
  await c.query("COMMIT");
  await c.end();
  return r.rows as T[];
}

const deps = () => ({ database: ctx.db.app, keyring: keyringFromEnvOrNull(), reader });

beforeAll(async () => {
  ctx = await setup();
  const s = client(ctx, await login(ctx, "super@scale.com", "super-senha-segura"));
  tenant = (
    await s.post("/platform/tenants", {
      name: "Sync Co",
      slug: "sync-co",
      admin: { name: "Ana", email: "ana@pub.com", password: "senha-ana-123456" },
    })
  ).json().id;
  other = (
    await s.post("/platform/tenants", {
      name: "Outra",
      slug: "outra-sync",
      admin: { name: "Ze", email: "ze@outra.com", password: "senha-do-ze-segura" },
    })
  ).json().id;
  a = client(ctx, await login(ctx, "ana@pub.com", "senha-ana-123456"), tenant);
  anaId = (await owner<{ id: string }>("SELECT id FROM users WHERE email = 'ana@pub.com'"))[0]!.id;
  // Cliente cadastrado à mão antes da importação (deve ser reaproveitado, não duplicado)
  await a.post("/customers", { name: "acme ltda" });
  const r = await a.post("/crm/connections", {
    provider: "bitrix24",
    label: "Bitrix",
    externalAccountId: "acme.bitrix24.com.br",
    authType: "webhook",
    secret: "https://acme.bitrix24.com.br/rest/1/abcdef123456/",
  });
  expect(r.statusCode).toBe(201);
  connId = r.json().id;
  // Validação real exige o Bitrix24; aqui a conexão é marcada ativa diretamente.
  await owner("UPDATE crm_connections SET status = 'active' WHERE id = $1", [connId]);
});
afterAll(async () => ctx?.close());

describe("carteira importada do Bitrix24", () => {
  it("exige funil escolhido antes de importar", async () => {
    const r = await a.post(`/crm/connections/${connId}/customer-sync`);
    expect(r.statusCode).toBe(409);
    expect(r.json().error.message).toContain("funil");
  });

  it("grava o funil nas configurações da conexão", async () => {
    const r = await a.patch(`/crm/connections/${connId}`, {
      settings: { syncPipelineId: "3", syncPipelineName: "Carteira CS" },
    });
    expect(r.statusCode).toBe(200);
    expect(r.json().settings.syncPipelineId).toBe("3");
    expect(
      (await a.patch(`/crm/connections/${connId}`, { settings: { syncPipelineId: "abc" } })).statusCode,
    ).toBe(400);
  });

  it("importa as empresas dos negócios, sem receita, com responsável pelo e-mail", async () => {
    const r = await syncPipelineCustomers(deps(), {
      tenantId: tenant,
      connectionId: connId,
      requestedBy: null,
    });
    expect(r.status).toBe("succeeded");
    expect(r.summary).toMatchObject({
      deals: 5,
      companies: 3,
      created: 2,
      matchedExisting: 1,
      withoutCompany: 1,
    });
    expect(r.summary!.ownersUnmatched).toEqual(["Bruno (bruno@fora.com)"]);

    const cs = (await a.get("/customers")).json() as {
      id: string;
      name: string;
      ownerUserId: string | null;
      mrrCents: number | null;
    }[];
    const list = Array.isArray(cs) ? cs : (cs as { items: typeof cs }).items;
    const names = list.map((c) => c.name).sort();
    expect(names).toEqual(["Loja Azul", "Padaria Central", "acme ltda"].sort());
    const padaria = list.find((c) => c.name === "Padaria Central")!;
    expect(padaria.ownerUserId).toBe(anaId);
    expect(list.every((c) => c.mrrCents === null)).toBe(true);

    // Negócio principal = o mais recente da empresa (50, não 40)
    const refs = (await a.get(`/customers/${padaria.id}/crm-refs`)).json();
    expect(refs).toHaveLength(1);
    expect(refs[0]).toMatchObject({ companyId: "7", dealId: "50", companyName: "Padaria Central" });

    const state = (await a.get(`/crm/connections/${connId}/customer-sync`)).json();
    expect(state.linkedCustomers).toBe(3);
    expect(state.lastSync.status).toBe("succeeded");
  });

  it("repetir a importação atualiza sem duplicar", async () => {
    bitrix.companies.set("9", "Loja Azul Matriz");
    const r = await syncPipelineCustomers(deps(), {
      tenantId: tenant,
      connectionId: connId,
      requestedBy: null,
    });
    expect(r.summary).toMatchObject({ created: 0, updated: 3 });
    const n = await owner<{ n: string }>("SELECT count(*) n FROM customers WHERE tenant_id = $1", [tenant]);
    expect(Number(n[0]!.n)).toBe(3);
  });

  it("reunião do cliente importado já nasce vinculada ao negócio principal", async () => {
    const refs = await owner<{ customer_id: string }>(
      "SELECT customer_id FROM crm_customer_refs WHERE external_company_id = '7'",
    );
    const customerId = refs[0]!.customer_id;
    const m = (await a.post("/meetings", { platform: "google_meet", customerId })).json();
    const links = (await a.get(`/meetings/${m.id}/crm-links`)).json();
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({
      origin: "automatic",
      entityType: "deal",
      externalRecordId: "50",
      validationStatus: "validated",
      active: true,
    });
    expect(links[0].snapshot.company.name).toBe("Padaria Central");

    // Vínculo manual não é trocado pelo automático
    const m2 = (await a.post("/meetings", { platform: "google_meet" })).json();
    await a.post(`/meetings/${m2.id}/crm-link`, { provider: "bitrix24", reference: "77" });
    await a.patch(`/meetings/${m2.id}`, { customerId });
    const l2 = (await a.get(`/meetings/${m2.id}/crm-links`))
      .json()
      .filter((l: { active: boolean }) => l.active);
    expect(l2).toHaveLength(1);
    expect(l2[0]).toMatchObject({ origin: "manual", externalRecordId: "77" });

    // Trocar o cliente de uma reunião sem vínculo manual troca o vínculo automático
    const azul = (
      await owner<{ customer_id: string }>(
        "SELECT customer_id FROM crm_customer_refs WHERE external_company_id = '9'",
      )
    )[0]!.customer_id;
    await a.patch(`/meetings/${m.id}`, { customerId: azul });
    const l3 = (await a.get(`/meetings/${m.id}/crm-links`))
      .json()
      .filter((l: { active: boolean }) => l.active);
    expect(l3[0]).toMatchObject({ origin: "automatic", externalRecordId: "39" });
  });

  it("evento de negócio novo no funil cria o cliente; fora do funil é ignorado", async () => {
    bitrix.companies.set("11", "Mercado Novo");
    bitrix.extra.set("60", deal("60", "11", "1"));
    bitrix.extra.set("61", deal("61", "12", "1", "0"));
    expect(await applyDealEvent(deps(), { tenantId: tenant, connectionId: connId, dealId: "60" })).toBe(
      "applied",
    );
    expect(await applyDealEvent(deps(), { tenantId: tenant, connectionId: connId, dealId: "61" })).toBe(
      "ignored",
    );
    const n = await owner<{ name: string }>(
      "SELECT name FROM customers WHERE tenant_id = $1 AND name = 'Mercado Novo'",
      [tenant],
    );
    expect(n).toHaveLength(1);
  });

  it("endereço de eventos: exige o token do webhook de saída e não vaza entre tenants", async () => {
    const url = (await a.post(`/crm/connections/${connId}/events-hook`)).json().url as string;
    expect(url).toMatch(/\/v1\/integrations\/bitrix24\/events\/[A-Za-z0-9_-]{20,64}$/);
    const path = url.replace(/^https?:\/\/[^/]+/, "");
    const send = (token: string, extra = "") =>
      ctx.app.inject({
        method: "POST",
        url: path,
        headers: { "content-type": "application/x-www-form-urlencoded" },
        payload: `event=ONCRMDEALUPDATE&data%5BFIELDS%5D%5BID%5D=999&auth%5Bdomain%5D=acme.bitrix24.com.br&auth%5Bapplication_token%5D=${token}${extra}`,
      });
    // Sem token cadastrado: recusado
    expect((await send("tokenteste000000000000")).statusCode).toBe(403);
    expect(
      (await a.put(`/crm/connections/${connId}/events-hook/token`, { token: "tokenteste000000000000" }))
        .statusCode,
    ).toBe(204);
    expect((await send("tokenerrado00000000000")).statusCode).toBe(403);
    // Evento de outro tipo é aceito e ignorado
    const ok = await ctx.app.inject({
      method: "POST",
      url: path,
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload:
        "event=ONCRMCONTACTADD&data%5BFIELDS%5D%5BID%5D=1&auth%5Bapplication_token%5D=tokenteste000000000000",
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ ok: true, ignored: true });
    // Chave desconhecida
    expect(
      (
        await ctx.app.inject({
          method: "POST",
          url: "/v1/integrations/bitrix24/events/naoexiste000000000000000",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          payload: "event=ONCRMDEALADD",
        })
      ).statusCode,
    ).toBe(404);
    const state = (await a.get(`/crm/connections/${connId}/customer-sync`)).json();
    expect(state.events).toMatchObject({ configured: true, hasAppToken: true });
    expect(state.events.lastEventAt).not.toBeNull();

    // Outro tenant não enxerga a conexão nem os vínculos
    const z = client(ctx, await login(ctx, "ze@outra.com", "senha-do-ze-segura"), other);
    expect((await z.get(`/crm/connections/${connId}/customer-sync`)).statusCode).toBe(404);
    expect((await z.post(`/crm/connections/${connId}/events-hook`)).statusCode).toBe(404);
    const leak = await owner<{ n: string }>("SELECT count(*) n FROM crm_customer_refs", [], other);
    expect(Number(leak[0]!.n)).toBe(0);
  });
});

describe("funil do Bitrix24 espelhado no kanban", () => {
  type Card = { id: string; title: string; stageId: string; status: string; amountCents: number | null };
  const board = async () => {
    const ps = (await a.get("/pipelines")).json() as {
      id: string;
      source: string | null;
      stages: { id: string; name: string }[];
    }[];
    const p = ps.find((x) => x.source === "bitrix24")!;
    const b = (await a.get(`/pipelines/${p.id}/board`)).json() as { deals: Card[] };
    return { p, deals: b.deals };
  };

  it("cada negócio com empresa vira um card ligado ao cliente, com etapa e valor do CRM", async () => {
    const r = await syncPipelineCustomers(deps(), {
      tenantId: tenant,
      connectionId: connId,
      requestedBy: null,
    });
    expect(r.status).toBe("succeeded");
    const { p, deals } = await board();
    expect(p.stages.map((s) => s.name)).toEqual(["Novo", "Proposta", "Renovado", "Cancelou"]);
    // 50, 49, 40, 39 (o 48 não tem empresa); o 60 veio por evento e não está mais na lista → arquivado
    expect(deals.map((d) => d.title).sort()).toEqual(
      ["Negócio 39", "Negócio 40", "Negócio 49", "Negócio 50"].sort(),
    );
    const d50 = deals.find((d) => d.title === "Negócio 50")!;
    expect(d50).toMatchObject({ amountCents: 50000, status: "open", stageId: p.stages[0]!.id });
    expect(r.summary!.cardsArchived).toBe(1);
  });

  it("card espelhado: etapa e dados só mudam no CRM; comentário do time é permitido", async () => {
    const { p, deals } = await board();
    const d50 = deals.find((d) => d.title === "Negócio 50")!;
    expect(
      (await a.post(`/deals/${d50.id}/move`, { stageId: p.stages[1]!.id, position: 1 })).statusCode,
    ).toBe(409);
    expect((await a.patch(`/deals/${d50.id}`, { title: "Outro" })).statusCode).toBe(409);
    expect(
      (
        await a.post("/deals", {
          pipelineId: p.id,
          stageId: p.stages[0]!.id,
          customerId: (await owner<{ id: string }>("SELECT id FROM customers LIMIT 1"))[0]!.id,
          title: "Manual",
        })
      ).statusCode,
    ).toBe(409);
    expect((await a.post(`/deals/${d50.id}/comments`, { text: "Ligar na segunda" })).statusCode).toBe(201);
  });

  it("negócio que avança no CRM move o card; o que sai do funil sai do quadro", async () => {
    bitrix.pages[0]![0] = { ...deal("50", "7", "1"), stage: "C3:WON" };
    bitrix.extra.set("39", deal("39", "9", null, "0"));
    bitrix.pages[1] = bitrix.pages[1]!.filter((d) => d.id !== "39");
    expect(await applyDealEvent(deps(), { tenantId: tenant, connectionId: connId, dealId: "50" })).toBe(
      "applied",
    );
    expect(await applyDealEvent(deps(), { tenantId: tenant, connectionId: connId, dealId: "39" })).toBe(
      "ignored",
    );
    const { deals } = await board();
    expect(deals.find((d) => d.title === "Negócio 50")).toMatchObject({ status: "won" });
    expect(deals.some((d) => d.title === "Negócio 39")).toBe(false);
    const d50 = deals.find((d) => d.title === "Negócio 50")!;
    const ev = (await a.get(`/deals/${d50.id}`)).json().events as {
      type: string;
      data: Record<string, unknown>;
    }[];
    expect(ev[0]).toMatchObject({ type: "moved", data: { toName: "Renovado", source: "bitrix24" } });
  });

  it("outro tenant não vê o funil espelhado", async () => {
    const z = client(ctx, await login(ctx, "ze@outra.com", "senha-do-ze-segura"), other);
    expect((await z.get("/pipelines")).json()).toEqual([]);
  });
});
