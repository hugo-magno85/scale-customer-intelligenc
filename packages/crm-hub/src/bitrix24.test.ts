import { describe, expect, it, vi } from "vitest";
import { RateLimiter } from "./http.js";
import { bitrixFactory, createBitrixClient, parseBitrixWebhook } from "./index.js";

const SECRET = "https://acme.bitrix24.com.br/rest/7/abc123secretcode/";
const hook = parseBitrixWebhook(SECRET, "acme.bitrix24.com.br");

type Reply = { status?: number; body: unknown; headers?: Record<string, string> };
/** fetch simulado: responde por método REST na ordem das chamadas. */
function fakeFetch(routes: Record<string, Reply | Reply[]>) {
  const calls: { method: string; body: Record<string, unknown> }[] = [];
  const fn = vi.fn(async (url: string, init: RequestInit) => {
    const method = url.slice(hook.base.length);
    calls.push({ method, body: JSON.parse(String(init.body)) });
    const r = routes[method];
    const rep = Array.isArray(r) ? r.shift()! : r;
    if (!rep) throw new Error(`rota não simulada: ${method}`);
    return new Response(JSON.stringify(rep.body), {
      status: rep.status ?? 200,
      headers: { "content-type": "application/json", ...rep.headers },
    });
  });
  return { fn: fn as unknown as typeof fetch, calls };
}
const client = (routes: Record<string, Reply | Reply[]>) => {
  const f = fakeFetch(routes);
  return {
    ...f,
    c: createBitrixClient(hook, { fetch: f.fn, sleep: async () => {}, limiter: new RateLimiter(1000, 1000) }),
  };
};

describe("Bitrix24 — URL do webhook", () => {
  it("aceita o formato oficial e extrai o usuário", () => {
    expect(hook).toEqual({
      host: "acme.bitrix24.com.br",
      userId: "7",
      base: "https://acme.bitrix24.com.br/rest/7/abc123secretcode/",
    });
    expect(
      parseBitrixWebhook("https://ACME.bitrix24.com/rest/1/xyz789", "https://acme.bitrix24.com/").host,
    ).toBe("acme.bitrix24.com");
  });

  it("recusa outros endereços (evita uso da API como proxy) e não vaza o código", () => {
    const bad = [
      "http://acme.bitrix24.com.br/rest/7/abc123secretcode/",
      "https://acme.bitrix24.com.br.evil.com/rest/7/abc123secretcode/",
      "https://evil.com/rest/7/abc123secretcode/",
      "https://acme.bitrix24.com.br/rest/7/abc123secretcode/crm.deal.get",
      "https://acme.bitrix24.com.br/rest/7/abc123secretcode/?x=1",
      "https://user:pw@acme.bitrix24.com.br/rest/7/abc123secretcode/",
      "https://acme.bitrix24.com.br:8443/rest/7/abc123secretcode/",
      "não é url",
    ];
    for (const s of bad) {
      expect(() => parseBitrixWebhook(s, "acme.bitrix24.com.br")).toThrow();
      try {
        parseBitrixWebhook(s, "acme.bitrix24.com.br");
      } catch (e) {
        expect((e as Error).message).not.toContain("abc123secretcode");
      }
    }
    expect(() => parseBitrixWebhook(SECRET, "outra.bitrix24.com.br")).toThrow(/outro portal/);
    expect(() =>
      bitrixFactory({ externalAccountId: "acme.bitrix24.com.br", secret: SECRET, authType: "oauth" }),
    ).toThrow(/webhook/);
  });
});

describe("Bitrix24 — chamadas", () => {
  it("valida a conexão pelas permissões do webhook", async () => {
    expect(
      await client({ scope: { body: { result: ["crm", "task", "user"] } } }).c.validateConnection(),
    ).toEqual({
      accountName: "acme.bitrix24.com.br",
    });
    await expect(client({ scope: { body: { result: ["task"] } } }).c.validateConnection()).rejects.toThrow(
      /permissão CRM/,
    );
  });

  it("negócio: título, etapa, empresa, contato e responsável", async () => {
    const { c, calls } = client({
      "crm.deal.get": {
        body: {
          result: {
            ID: "10",
            TITLE: "Renovação 2027",
            STAGE_ID: "C2:NEW",
            COMPANY_ID: "9",
            CONTACT_ID: "84",
            ASSIGNED_BY_ID: "3",
          },
        },
      },
      "crm.company.get": { body: { result: { ID: "9", TITLE: "ACME Ltda" } } },
      "crm.contact.get": {
        body: {
          result: {
            ID: "84",
            NAME: "Ana",
            LAST_NAME: "Souza",
            EMAIL: [{ VALUE: "ana@acme.com", VALUE_TYPE: "WORK" }],
          },
        },
      },
      "user.get": { body: { result: [{ ID: "3", NAME: "Hugo", LAST_NAME: "M." }] } },
    });
    expect(await c.getRecord("deal", "10")).toEqual({
      deal: { id: "10", title: "Renovação 2027", stage: "C2:NEW" },
      company: { id: "9", name: "ACME Ltda" },
      contact: { id: "84", name: "Ana Souza", email: "ana@acme.com" },
      owner: { id: "3", name: "Hugo M." },
      recordUrl: "https://acme.bitrix24.com.br/crm/deal/details/10/",
    });
    expect(calls[0]).toEqual({ method: "crm.deal.get", body: { id: "10" } });
    expect(calls[3]!.body).toEqual({ filter: { ID: "3" }, select: ["ID", "NAME", "LAST_NAME"] });
  });

  it("sem empresa/contato e sem permissão de usuários: não inventa dados", async () => {
    const { c } = client({
      "crm.deal.get": {
        body: {
          result: {
            ID: "11",
            TITLE: "Deal",
            STAGE_ID: "NEW",
            COMPANY_ID: "0",
            CONTACT_ID: null,
            ASSIGNED_BY_ID: "5",
          },
        },
      },
      "user.get": { status: 401, body: { error: "insufficient_scope", error_description: "x" } },
    });
    const r = await c.getRecord("deal", "11");
    expect(r.company).toBeNull();
    expect(r.contact).toBeNull();
    expect(r.owner).toEqual({ id: "5", name: "Usuário 5" });
  });

  it("erros do Bitrix viram mensagens claras", async () => {
    await expect(
      client({
        "crm.deal.get": { status: 400, body: { error: "", error_description: "Not found" } },
      }).c.getRecord("deal", "99"),
    ).rejects.toThrow("Registro não encontrado no Bitrix24");
    await expect(
      client({
        "crm.deal.get": { status: 400, body: { error: "", error_description: "Access denied" } },
      }).c.getRecord("deal", "99"),
    ).rejects.toThrow(/permissão para acessar este registro/);
    await expect(
      client({
        scope: {
          status: 401,
          body: { error: "INVALID_CREDENTIALS", error_description: "Invalid request credentials" },
        },
      }).c.validateConnection(),
    ).rejects.toThrow(/não encontrado ou desativado/);
    await expect(client({}).c.getRecord("deal", "1; drop")).rejects.toThrow("ID do registro inválido");
  });

  it("limite de requisições: espera e tenta de novo", async () => {
    const { c, calls } = client({
      "crm.company.get": [
        { status: 503, body: { error: "QUERY_LIMIT_EXCEEDED", error_description: "Too many requests" } },
        { body: { result: { ID: "9", TITLE: "ACME" } } },
      ],
    });
    expect((await c.getRecord("company", "9")).company).toEqual({ id: "9", name: "ACME" });
    expect(calls.filter((x) => x.method === "crm.company.get")).toHaveLength(2);
  });

  it("escrita: comentário na timeline e tarefa vinculada ao negócio", async () => {
    const { c, calls } = client({
      "crm.timeline.comment.add": { body: { result: 999 } },
      "tasks.task.add": { body: { result: { task: { id: "3711" } } } },
    });
    expect(await c.publishNote("deal", "10", { title: "Resumo", body: "Texto" }, "k")).toEqual({
      externalNoteId: "999",
    });
    expect(calls[0]!.body).toEqual({
      fields: { ENTITY_ID: 10, ENTITY_TYPE: "deal", COMMENT: "Resumo\n\nTexto" },
    });
    expect(
      await c.createTask(
        "deal",
        "10",
        { title: "Treinar equipe", dueDate: "2026-12-10", ownerExternalId: null },
        "k",
      ),
    ).toEqual({ externalTaskId: "3711" });
    expect(calls[1]!.body).toEqual({
      fields: {
        TITLE: "Treinar equipe",
        RESPONSIBLE_ID: 7,
        DEADLINE: "2026-12-10T18:00:00",
        UF_CRM_TASK: ["D_10"],
      },
    });
  });

  it("campos do negócio: cria os que faltam uma vez e grava os valores", async () => {
    const { c, calls } = client({
      "crm.deal.userfield.list": [
        { body: { result: [{ FIELD_NAME: "UF_CRM_SCI_HEALTH" }] } },
        { body: { result: [] } },
        { body: { result: [] } },
      ],
      "crm.deal.userfield.add": [{ body: { result: 101 } }, { body: { result: 102 } }],
      "crm.deal.update": [{ body: { result: true } }, { body: { result: true } }],
    });
    const v = { healthScore10: 6.8, riskLabel: "Alto", analyzedAt: "2026-11-27T12:00:00.000Z" };
    expect(await c.updateSummaryFields!("deal", "10", v)).toEqual({
      fields: ["UF_CRM_SCI_HEALTH", "UF_CRM_SCI_RISK", "UF_CRM_SCI_LAST_ANALYSIS"],
      warnings: [],
    });
    expect(
      calls
        .filter((x) => x.method === "crm.deal.userfield.add")
        .map((x) => (x.body.fields as { FIELD_NAME: string }).FIELD_NAME),
    ).toEqual(["SCI_RISK", "SCI_LAST_ANALYSIS"]);
    expect(calls.find((x) => x.method === "crm.deal.update")!.body).toEqual({
      id: "10",
      fields: {
        UF_CRM_SCI_HEALTH: 6.8,
        UF_CRM_SCI_RISK: "Alto",
        UF_CRM_SCI_LAST_ANALYSIS: "2026-11-27T12:00:00.000Z",
      },
      params: { REGISTER_SONET_EVENT: "N" },
    });
    // segunda vez no mesmo portal: não lista/cria de novo
    await c.updateSummaryFields!("deal", "10", v);
    expect(calls.filter((x) => x.method === "crm.deal.userfield.list")).toHaveLength(3);
    expect((await c.updateSummaryFields!("company", "9", v)).fields).toEqual([]);
  });

  it("sem permissão para criar campos: avisa e não falha o envio", async () => {
    const other = parseBitrixWebhook("https://beta.bitrix24.com/rest/1/zzz999code/", "beta.bitrix24.com");
    const f = fakeFetch({
      "crm.deal.userfield.list": [
        { body: { result: [] } },
        { body: { result: [] } },
        { body: { result: [] } },
      ],
      "crm.deal.userfield.add": [
        { status: 400, body: { error: "", error_description: "Access denied." } },
        { status: 400, body: { error: "", error_description: "Access denied." } },
        { status: 400, body: { error: "", error_description: "Access denied." } },
      ],
    });
    // fetch simulado usa a base do portal principal; aqui reescrevemos a URL
    const fetchOther = ((url: string, init: RequestInit) =>
      f.fn(url.replace(other.base, hook.base), init)) as typeof fetch;
    const c = createBitrixClient(other, {
      fetch: fetchOther,
      sleep: async () => {},
      limiter: new RateLimiter(1000, 1000),
    });
    const r = await c.updateSummaryFields!("deal", "10", {
      healthScore10: 5,
      riskLabel: "Baixo",
      analyzedAt: "2026-11-27T00:00:00Z",
    });
    expect(r.fields).toEqual([]);
    expect(r.warnings[0]).toMatch(/permissão de configurar o CRM/);
  });
});

describe("Bitrix24 — leitura do funil (importação da carteira)", () => {
  it("lista os funis de negócios", async () => {
    const { c, calls } = client({
      "crm.category.list": {
        body: {
          result: {
            categories: [
              { id: 0, name: "Geral", isDefault: "Y" },
              { id: 3, name: "Carteira CS", isDefault: "N" },
            ],
          },
        },
      },
    });
    expect(await c.listPipelines()).toEqual([
      { id: "0", name: "Geral", isDefault: true },
      { id: "3", name: "Carteira CS", isDefault: false },
    ]);
    expect(calls[0]!.body).toEqual({ entityTypeId: 2 });
  });

  it("etapas do funil com a semântica de ganho/perdido do Bitrix24", async () => {
    const { c, calls } = client({
      "crm.status.list": {
        body: {
          result: [
            { STATUS_ID: "C3:NEW", NAME: "Novo", SORT: "10", EXTRA: { SEMANTICS: null, COLOR: "#39A8EF" } },
            { STATUS_ID: "C3:WON", NAME: "Renovado", SORT: "60", EXTRA: { SEMANTICS: "S" } },
            { STATUS_ID: "C3:LOSE", NAME: "Cancelou", SORT: "70", SEMANTICS: "F" },
            { STATUS_ID: "C3:1", NAME: "Sem resposta", SORT: "80", EXTRA: { SEMANTICS: "F" } },
          ],
        },
      },
    });
    const st = await c.listStages("3");
    expect(st.map((s) => [s.id, s.name, s.kind])).toEqual([
      ["C3:NEW", "Novo", "open"],
      ["C3:WON", "Renovado", "won"],
      ["C3:LOSE", "Cancelou", "lost"],
      ["C3:1", "Sem resposta", "lost"],
    ]);
    expect(calls[0]!.body).toMatchObject({ filter: { ENTITY_ID: "DEAL_STAGE_3" } });
    await expect(c.listStages("3; DROP")).rejects.toThrow();
  });

  it("pagina os negócios do funil pelo campo next", async () => {
    const d = (id: string, company: string) => ({
      ID: id,
      TITLE: `N${id}`,
      COMPANY_ID: company,
      ASSIGNED_BY_ID: "1",
      STAGE_ID: "C3:NEW",
      CATEGORY_ID: "3",
      CLOSED: "N",
    });
    const { c, calls } = client({
      "crm.deal.list": [
        { body: { result: [d("9", "7"), d("8", "0")], next: 50, total: 51 } },
        { body: { result: [d("1", "5")], total: 51 } },
      ],
    });
    const pages = [];
    for await (const p of c.listPipelineDeals("3")) pages.push(p);
    expect(pages).toHaveLength(2);
    expect(pages[0]![1]!.companyId).toBeNull();
    expect(pages[0]![0]).toMatchObject({
      id: "9",
      companyId: "7",
      pipelineId: "3",
      url: "https://acme.bitrix24.com.br/crm/deal/details/9/",
    });
    expect(calls.map((x) => x.body.start)).toEqual([0, 50]);
    expect(calls[0]!.body.FILTER).toEqual({ CATEGORY_ID: 3 });
    await expect(c.listPipelineDeals("3 OR 1").next()).rejects.toThrow("Funil inválido");
  });

  it("busca empresas por lote (@ID) e usuários com e-mail", async () => {
    const { c, calls } = client({
      "crm.company.list": { body: { result: [{ ID: "7", TITLE: " Padaria " }] } },
      "user.get": { body: { result: [{ ID: "1", NAME: "Ana", LAST_NAME: "Lima", EMAIL: "Ana@X.com " }] } },
    });
    const cs = await c.getCompanies(["7", "7", "x"]);
    expect(cs.get("7")).toEqual({
      id: "7",
      name: "Padaria",
      url: "https://acme.bitrix24.com.br/crm/company/details/7/",
    });
    expect(calls[0]!.body.filter).toEqual({ "@ID": [7] });
    const us = await c.getUsers(["1"]);
    expect(us.get("1")).toEqual({ id: "1", name: "Ana Lima", email: "ana@x.com" });
  });

  it("negócio inexistente devolve null", async () => {
    const { c } = client({
      "crm.deal.get": { status: 400, body: { error: "", error_description: "Not found" } },
    });
    expect(await c.getDeal("123")).toBeNull();
  });
});
