import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { client, login, setup, type Ctx } from "./helpers.js";

let ctx: Ctx;
let superCookie = "";
const tenant: Record<"both" | "assistant" | "hub", string> = { both: "", assistant: "", hub: "" };
const admin: Record<"both" | "assistant" | "hub", string> = { both: "", assistant: "", hub: "" };

async function createTenant(slug: string, modules?: string[]) {
  const r = await client(ctx, superCookie).post("/platform/tenants", {
    name: `Empresa ${slug}`,
    slug,
    ...(modules ? { modules } : {}),
    admin: { name: `Admin ${slug}`, email: `admin@${slug}.com`, password: `senha-${slug}-123456` },
  });
  expect(r.statusCode).toBe(201);
  return r.json() as { id: string; modules: string[] };
}

beforeAll(async () => {
  ctx = await setup();
  superCookie = await login(ctx, "super@scale.com", "super-senha-segura");
  const both = await createTenant("ambos");
  const a = await createTenant("so-assistant", ["assistant"]);
  const h = await createTenant("so-hub", ["hub"]);
  expect(both.modules).toEqual(["assistant", "hub"]);
  expect(a.modules).toEqual(["assistant"]);
  expect(h.modules).toEqual(["hub"]);
  tenant.both = both.id;
  tenant.assistant = a.id;
  tenant.hub = h.id;
  admin.both = await login(ctx, "admin@ambos.com", "senha-ambos-123456");
  admin.assistant = await login(ctx, "admin@so-assistant.com", "senha-so-assistant-123456");
  admin.hub = await login(ctx, "admin@so-hub.com", "senha-so-hub-123456");
});

afterAll(async () => ctx?.close());

describe("módulos contratados", () => {
  it("/me informa os módulos de cada tenant", async () => {
    const me = (await client(ctx, admin.assistant).get("/auth/me")).json();
    expect(me.memberships[0].modules).toEqual(["assistant"]);
  });

  it("criar tenant sem módulo é recusado", async () => {
    const r = await client(ctx, superCookie).post("/platform/tenants", {
      name: "Sem módulo",
      slug: "sem-modulo",
      modules: [],
      admin: { name: "X", email: "x@sem.com", password: "senha-sem-modulo-123" },
    });
    expect(r.statusCode).toBe(400);
  });

  it("tenant só com Assistant usa calls e playbooks, mas não o Hub", async () => {
    const c = client(ctx, admin.assistant, tenant.assistant);
    expect((await c.get("/meetings")).statusCode).toBe(200);
    expect((await c.get("/playbooks")).statusCode).toBe(200);
    const h = await c.get("/health/customers");
    expect(h.statusCode).toBe(403);
    expect(h.json().error.message).toContain("Customer Health Hub");
    expect((await c.get("/opportunities")).statusCode).toBe(403);
    expect((await c.get("/dashboard/summary")).statusCode).toBe(403);
    expect((await c.get("/settings/health")).statusCode).toBe(403);
  });

  it("tenant só com Hub usa a carteira e a saúde, mas não as calls", async () => {
    const c = client(ctx, admin.hub, tenant.hub);
    expect((await c.get("/health/customers")).statusCode).toBe(200);
    expect((await c.get("/dashboard/summary")).statusCode).toBe(200);
    const m = await c.get("/meetings");
    expect(m.statusCode).toBe(403);
    expect(m.json().error.message).toContain("Scale Assistant");
    expect((await c.get("/playbooks")).statusCode).toBe(403);
    expect((await c.get("/skill")).statusCode).toBe(403);
  });

  it("áreas comuns ficam liberadas para os dois", async () => {
    for (const k of ["assistant", "hub"] as const) {
      const c = client(ctx, admin[k], tenant[k]);
      expect((await c.get("/customers")).statusCode).toBe(200);
      expect((await c.get("/members")).statusCode).toBe(200);
      expect((await c.get("/crm/connections")).statusCode).toBe(200);
      expect((await c.get("/tasks")).statusCode).toBe(200);
    }
  });

  it("superadmin libera e retira módulos, com auditoria", async () => {
    const s = client(ctx, superCookie);
    const up = await s.patch(`/platform/tenants/${tenant.assistant}/modules`, {
      modules: ["hub", "assistant"],
    });
    expect(up.statusCode).toBe(200);
    expect(up.json().modules).toEqual(["assistant", "hub"]);
    const c = client(ctx, admin.assistant, tenant.assistant);
    expect((await c.get("/health/customers")).statusCode).toBe(200);

    const down = await s.patch(`/platform/tenants/${tenant.assistant}/modules`, { modules: ["assistant"] });
    expect(down.json().modules).toEqual(["assistant"]);
    expect((await c.get("/health/customers")).statusCode).toBe(403);

    const logs = (await client(ctx, admin.assistant, tenant.assistant).get("/audit-logs")).json() as {
      action: string;
    }[];
    expect(logs.filter((l) => l.action === "tenant.modules.updated")).toHaveLength(2);
    expect((await s.patch(`/platform/tenants/${tenant.assistant}/modules`, { modules: [] })).statusCode).toBe(
      400,
    );
  });

  it("admin do tenant não consegue liberar módulo para si", async () => {
    const r = await client(ctx, admin.hub).patch(`/platform/tenants/${tenant.hub}/modules`, {
      modules: ["assistant", "hub"],
    });
    expect(r.statusCode).toBe(403);
    // Nem direto no banco, com o papel da aplicação e o contexto do próprio tenant.
    const app = new pg.Client({ connectionString: ctx.db.appUrl });
    await app.connect();
    try {
      await app.query("BEGIN");
      await app.query("SELECT set_config('app.tenant_id', $1, true)", [tenant.hub]);
      await expect(
        app.query("UPDATE tenants SET modules = ARRAY['assistant','hub'] WHERE id = $1", [tenant.hub]),
      ).rejects.toThrow(/superadmin/);
    } finally {
      await app.query("ROLLBACK").catch(() => undefined);
      await app.end();
    }
  });
});
