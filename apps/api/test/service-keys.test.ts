import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ORIGIN, client, login, setup, type Ctx } from "./helpers.js";

let ctx: Ctx;
let tenant = "";
let otherTenant = "";
let admin = "";
let analystId = "";
let customerId = "";
let otherCustomerId = "";

beforeAll(async () => {
  ctx = await setup();
  const s = client(ctx, await login(ctx, "super@scale.com", "super-senha-segura"));
  tenant = (
    await s.post("/platform/tenants", {
      name: "Chave Co",
      slug: "chave-co",
      admin: { name: "Ana", email: "ana@chave.com", password: "senha-da-ana-segura" },
    })
  ).json().id;
  otherTenant = (
    await s.post("/platform/tenants", {
      name: "Outra Chave",
      slug: "outra-chave",
      admin: { name: "Bia", email: "bia@outra.com", password: "senha-da-bia-segura" },
    })
  ).json().id;
  admin = await login(ctx, "ana@chave.com", "senha-da-ana-segura");
  const a = client(ctx, admin, tenant);
  const roles = (await a.get("/roles")).json();
  analystId = (
    await a.post("/members", {
      name: "Ivo Analista",
      email: "ivo@chave.com",
      password: "senha-do-ivo-segura",
      roleId: roles.find((r: { systemKey: string }) => r.systemKey === "analyst").id,
    })
  ).json().userId;
  customerId = (await a.post("/customers", { name: "Cliente Real" })).json().id;
  const bia = await login(ctx, "bia@outra.com", "senha-da-bia-segura");
  otherCustomerId = (
    await client(ctx, bia, otherTenant).post("/customers", { name: "Cliente da Outra" })
  ).json().id;
});
afterAll(async () => ctx.close());

/** Chamada como integração: só Bearer da chave + usuário que age (sem cookie). */
function svc(key: string, acting?: string, tenantId?: string) {
  const headers: Record<string, string> = { authorization: `Bearer ${key}` };
  if (acting) headers["x-acting-user-id"] = acting;
  if (tenantId) headers["x-tenant-id"] = tenantId;
  const call = (method: "GET" | "POST" | "PATCH", url: string, payload?: object) =>
    ctx.app.inject({ method, url: `/v1${url}`, headers, ...(payload ? { payload } : {}) });
  return {
    get: (u: string) => call("GET", u),
    post: (u: string, p?: object) => call("POST", u, p),
    patch: (u: string, p?: object) => call("PATCH", u, p),
  };
}

describe("chaves de serviço do tenant", () => {
  let key = "";
  let keyId = "";

  it("admin cria a chave pela sessão do navegador; a chave aparece uma única vez", async () => {
    const a = client(ctx, admin, tenant);
    const r = await a.post("/service-keys", {
      name: "MCP do Claude",
      permissions: [
        "customers.read",
        "customers.manage",
        "action_plans.read",
        "action_plans.manage",
        "reports.read",
      ],
      expiresInDays: 30,
    });
    expect(r.statusCode).toBe(201);
    key = r.json().key;
    keyId = r.json().id;
    expect(key).toMatch(/^sci_svc_/);
    expect(r.json().keyPrefix).toBe(key.slice(0, 14));
    const listed = (await a.get("/service-keys")).json();
    expect(listed).toHaveLength(1);
    expect(JSON.stringify(listed)).not.toContain(key);
    expect(listed[0].expiresAt).toBeTruthy();
  });

  it("recusa permissões administrativas e chave sem validade longa demais", async () => {
    const a = client(ctx, admin, tenant);
    expect((await a.post("/service-keys", { name: "x", permissions: ["users.manage"] })).statusCode).toBe(
      400,
    );
    expect(
      (await a.post("/service-keys", { name: "x", permissions: ["customers.read"], expiresInDays: 1000 }))
        .statusCode,
    ).toBe(400);
  });

  it("acessa a API agindo como um membro, sem precisar de x-tenant-id", async () => {
    const r = await svc(key, "ana@chave.com").get("/customers");
    expect(r.statusCode).toBe(200);
    expect(r.json().items.map((c: { id: string }) => c.id)).toEqual([customerId]);
    const t = await svc(key, "ANA@chave.com", tenant).post("/tasks", {
      title: "Ligar para o cliente",
      customerId,
    });
    expect(t.statusCode).toBe(201);
  });

  it("exige usuário membro ativo em x-acting-user-id", async () => {
    expect((await svc(key).get("/customers")).statusCode).toBe(403);
    expect((await svc(key, "bia@outra.com").get("/customers")).statusCode).toBe(403);
    expect((await svc(key, "ninguem@chave.com").get("/customers")).statusCode).toBe(403);
  });

  it("não serve para outra empresa", async () => {
    expect((await svc(key, "ana@chave.com", otherTenant).get("/customers")).statusCode).toBe(403);
    expect((await svc(key, "ana@chave.com").get(`/customers/${otherCustomerId}`)).statusCode).toBe(404);
  });

  it("permissão efetiva = chave ∩ papel do usuário", async () => {
    // analista não tem customers.manage, mesmo que a chave tenha
    const asAnalyst = svc(key, analystId);
    expect((await asAnalyst.get("/customers")).statusCode).toBe(200);
    expect((await asAnalyst.post("/customers", { name: "Não pode" })).statusCode).toBe(403);
    // admin tem meetings.read, mas a chave não
    expect((await svc(key, "ana@chave.com").get("/meetings")).statusCode).toBe(403);
    const me = (await svc(key, "ana@chave.com").get("/auth/me")).json();
    expect(me.memberships).toHaveLength(1);
    expect(me.memberships[0].permissions).not.toContain("meetings.read");
  });

  it("chave não gerencia credenciais, não emite token de extensão nem faz logout", async () => {
    const s = svc(key, "ana@chave.com");
    expect((await s.get("/service-keys")).statusCode).toBe(403);
    expect((await s.post("/service-keys", { name: "y", permissions: ["customers.read"] })).statusCode).toBe(
      403,
    );
    expect((await s.post("/auth/extension-token")).statusCode).toBe(401);
    expect((await s.post("/auth/logout")).statusCode).toBe(403);
  });

  it("ações feitas pela chave aparecem na auditoria com o id da chave", async () => {
    const logs = (await client(ctx, admin, tenant).get("/audit-logs?limit=50")).json();
    const items = Array.isArray(logs) ? logs : logs.items;
    expect(items.some((l: { action: string }) => l.action === "service_key.created")).toBe(true);
    const byKey = items.filter(
      (l: { metadata?: { viaServiceKeyId?: string } }) => l.metadata?.viaServiceKeyId === keyId,
    );
    expect(byKey.length).toBeGreaterThan(0);
  });

  it("chave inválida ou revogada não autentica", async () => {
    expect((await svc("sci_svc_invalida", "ana@chave.com").get("/customers")).statusCode).toBe(401);
    const a = client(ctx, admin, tenant);
    const r = await a.post(`/service-keys/${keyId}/revoke`);
    expect(r.statusCode).toBe(200);
    expect(r.json().revokedAt).toBeTruthy();
    expect((await svc(key, "ana@chave.com").get("/customers")).statusCode).toBe(401);
    expect((await a.post(`/service-keys/${keyId}/revoke`)).statusCode).toBe(200);
  });

  it("chave no cookie é ignorada e outra empresa não vê as chaves", async () => {
    const r = await ctx.app.inject({
      method: "GET",
      url: "/v1/customers",
      headers: { origin: ORIGIN, "x-tenant-id": tenant, "x-acting-user-id": "ana@chave.com" },
      cookies: { sci_session: key },
    });
    expect(r.statusCode).toBe(401);
    const bia = await login(ctx, "bia@outra.com", "senha-da-bia-segura");
    expect((await client(ctx, bia, otherTenant).get("/service-keys")).json()).toEqual([]);
  });
});
