import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { memoryAuditSink } from "../src/utils/audit.js";
import { startFakeApi, type FakeApi } from "./fixtures/fake-system-api.js";
import { connect, identityFor, testEnv } from "./helpers.js";

let api: FakeApi;
beforeAll(async () => {
  api = await startFakeApi();
});
afterAll(() => api.close());
afterEach(() => {
  for (const k of Object.keys(api.behavior)) delete (api.behavior as Record<string, unknown>)[k];
  api.requests.length = 0;
});

const env = () => testEnv({ SYSTEM_API_URL: api.url });

describe("inicialização e listagem", () => {
  it("inicializa, informa o servidor e lista as 16 ferramentas para o gestor", async () => {
    const s = await connect(env(), await identityFor(env(), { roles: ["gestor"] }));
    expect(s.client.getServerVersion()?.name).toBe("scale-mcp-server");
    const { tools } = await s.client.listTools();
    expect(tools).toHaveLength(16);
    const names = tools.map((t) => t.name);
    for (const n of ["buscar_clientes", "criar_tarefa", "analisar_churn", "gerar_relatorio"])
      expect(names).toContain(n);
    const write = tools.find((t) => t.name === "atualizar_cliente")!;
    expect(write.annotations?.destructiveHint).toBe(true);
    expect(Object.keys(write.inputSchema.properties ?? {})).toContain("confirmacao");
    const { resources } = await s.client.listResources();
    expect(resources.map((r) => r.uri)).toContain("sistema://identidade");
    const { prompts } = await s.client.listPrompts();
    expect(prompts.length).toBeGreaterThanOrEqual(2);
    await s.close();
  });

  it("leitor não vê ferramentas de escrita", async () => {
    const s = await connect(env(), await identityFor(env(), { roles: ["leitor"] }));
    const names = (await s.client.listTools()).tools.map((t) => t.name);
    expect(names).toContain("buscar_clientes");
    expect(names.some((n) => n.startsWith("criar_") || n.startsWith("atualizar_"))).toBe(false);
    await s.close();
  });

  it("escopo avulso libera só o que foi concedido", async () => {
    const s = await connect(env(), await identityFor(env(), { roles: [], scopes: ["tarefas:ler"] }));
    expect((await s.client.listTools()).tools.map((t) => t.name)).toEqual(["buscar_tarefas"]);
    await s.close();
  });

  it("modo somente leitura esconde e bloqueia escritas", async () => {
    const e = testEnv({ SYSTEM_API_URL: api.url, MCP_READ_ONLY: "true" });
    const s = await connect(e, await identityFor(e));
    const names = (await s.client.listTools()).tools.map((t) => t.name);
    expect(names.some((n) => n.startsWith("criar_"))).toBe(false);
    await s.close();
  });
});

describe("execução e validação", () => {
  it("consulta clientes reais da API enviando empresa, usuário e chave", async () => {
    const s = await connect(env(), await identityFor(env(), { user: "ana" }));
    const r = await s.call("buscar_clientes", { busca: "aurora" });
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent?.clientes).toHaveLength(1);
    expect(r.structuredContent?.clientes[0].name).toBe("Padaria Aurora");
    const req = api.requests.at(-1)!;
    expect(req.headers["x-tenant-id"]).toBe("empresa-a");
    expect(req.headers["x-acting-user-id"]).toBe("ana");
    expect(req.headers.authorization).toBe("Bearer chave-de-teste");
    expect(req.query.q).toBe("aurora");
    await s.close();
  });

  it("rejeita parâmetros inválidos sem chamar a API", async () => {
    const s = await connect(env(), await identityFor(env()));
    const r = await s.call("buscar_clientes", { limite: 5000 });
    expect(r.isError).toBe(true);
    const r2 = await s.call("buscar_contatos", { cliente_id: "../../admin" });
    expect(r2.isError).toBe(true);
    expect(api.requests).toHaveLength(0);
    await s.close();
  });

  it("consulta indicadores com período", async () => {
    const s = await connect(env(), await identityFor(env()));
    const r = await s.call("consultar_indicadores", { de: "2026-01-01", ate: "2026-01-31" });
    expect(r.isError).toBeFalsy();
    expect(JSON.stringify(r.structuredContent)).toContain("active_customers");
    await s.close();
  });
});

describe("isolamento entre empresas", () => {
  it("cada empresa vê apenas os próprios clientes", async () => {
    const a = await connect(env(), await identityFor(env(), { tenant: "empresa-a" }));
    const b = await connect(env(), await identityFor(env(), { tenant: "empresa-b" }));
    const ra = await a.call("buscar_clientes", {});
    const rb = await b.call("buscar_clientes", {});
    expect(ra.structuredContent?.clientes.map((c: { id: string }) => c.id)).toEqual(["c1", "c2"]);
    expect(rb.structuredContent?.clientes.map((c: { id: string }) => c.id)).toEqual(["c9"]);
    await a.close();
    await b.close();
  });

  it("não há parâmetro de empresa nas ferramentas (vem só do token)", async () => {
    const s = await connect(env(), await identityFor(env()));
    for (const t of (await s.client.listTools()).tools) {
      const props = Object.keys(t.inputSchema.properties ?? {});
      expect(props.some((p) => /tenant|empresa/i.test(p))).toBe(false);
    }
    await s.close();
  });

  it("bloqueia resposta da API que contenha dados de outra empresa", async () => {
    const s = await connect(env(), await identityFor(env()));
    api.behavior.leakTenant = "empresa-b";
    const r = await s.call("buscar_clientes", {});
    expect(r.isError).toBe(true);
    expect(r.structuredContent?.erro.codigo).toBe("TENANT_MISMATCH");
    expect(JSON.stringify(r)).not.toContain("VAZAMENTO");
    await s.close();
  });

  it("não acessa registro de outra empresa por id", async () => {
    const s = await connect(env(), await identityFor(env(), { tenant: "empresa-a" }));
    const r = await s.call("atualizar_cliente", { cliente_id: "c9", nome: "Hackeado" });
    expect(r.isError).toBe(true);
    expect(r.structuredContent?.erro.codigo).toBe("NOT_FOUND");
    expect(api.data.customers.find((c) => c.id === "c9")?.name).toBe("Cliente da Empresa B");
    await s.close();
  });
});

describe("falhas da API", () => {
  it("sem SYSTEM_API_URL responde NOT_CONFIGURED (nunca simula sucesso)", async () => {
    const e = testEnv();
    const s = await connect(e, await identityFor(e));
    for (const [tool, args] of [
      ["buscar_clientes", {}],
      ["criar_tarefa", { titulo: "Teste", cliente_id: "c1" }],
      ["analisar_churn", {}],
    ] as const) {
      const r = await s.call(tool, args);
      expect(r.isError, tool).toBe(true);
      expect(r.structuredContent?.erro.codigo, tool).toBe("NOT_CONFIGURED");
    }
    await s.close();
  });

  it("erro 500 é repetido em leituras e devolvido como UPSTREAM", async () => {
    const s = await connect(env(), await identityFor(env()));
    api.behavior.failTimes = 10;
    const r = await s.call("buscar_clientes", {});
    expect(r.structuredContent?.erro.codigo).toBe("UPSTREAM");
    expect(api.requests).toHaveLength(3);
    await s.close();
  });

  it("recupera após falha temporária", async () => {
    const s = await connect(env(), await identityFor(env()));
    api.behavior.failTimes = 1;
    const r = await s.call("buscar_clientes", {});
    expect(r.isError).toBeFalsy();
    expect(api.requests).toHaveLength(2);
    await s.close();
  });

  it("escritas não são repetidas automaticamente", async () => {
    const s = await connect(env(), await identityFor(env()));
    api.behavior.failTimes = 10;
    const r = await s.call("criar_tarefa", { titulo: "Não duplicar", cliente_id: "c1" });
    expect(r.isError).toBe(true);
    expect(api.requests.filter((q) => q.method === "POST")).toHaveLength(1);
    await s.close();
  });

  it("timeout vira erro TIMEOUT", async () => {
    const e = testEnv({ SYSTEM_API_URL: api.url, SYSTEM_API_TIMEOUT_MS: "500", SYSTEM_API_RETRIES: "0" });
    const s = await connect(e, await identityFor(e));
    api.behavior.delayMs = 1500;
    const r = await s.call("buscar_clientes", {});
    expect(r.structuredContent?.erro.codigo).toBe("TIMEOUT");
    await s.close();
  });

  it("401, 403, 404, 422 e resposta não-JSON têm mensagens próprias e sem segredos", async () => {
    const s = await connect(env(), await identityFor(env()));
    const cases: [number, string][] = [
      [401, "UPSTREAM"],
      [403, "FORBIDDEN"],
      [404, "NOT_FOUND"],
      [422, "VALIDATION"],
    ];
    for (const [status, code] of cases) {
      api.behavior.status = status;
      const r = await s.call("buscar_clientes", {});
      expect(r.structuredContent?.erro.codigo, String(status)).toBe(code);
      expect(JSON.stringify(r)).not.toContain("chave-de-teste");
    }
    delete api.behavior.status;
    api.behavior.nonJson = true;
    const r = await s.call("buscar_clientes", {});
    expect(r.structuredContent?.erro.codigo).toBe("UPSTREAM");
    await s.close();
  });

  it("API fora do ar vira UPSTREAM", async () => {
    const e = testEnv({ SYSTEM_API_URL: "http://127.0.0.1:1", SYSTEM_API_RETRIES: "0" });
    const s = await connect(e, await identityFor(e));
    const r = await s.call("buscar_clientes", {});
    expect(r.structuredContent?.erro.codigo).toBe("UPSTREAM");
    await s.close();
  });
});

describe("escrita, confirmação e auditoria", () => {
  it("cria tarefa de verdade e registra auditoria", async () => {
    const audit = memoryAuditSink();
    const e = env();
    const id = await identityFor(e, { user: "ana" });
    const s = await connect(e, id, buildApp(e, { audit }));
    const before = api.data.tasks.length;
    const r = await s.call("criar_tarefa", {
      titulo: "Enviar proposta",
      cliente_id: "c1",
      prazo: "2026-12-20",
    });
    expect(r.isError).toBeFalsy();
    expect(api.data.tasks).toHaveLength(before + 1);
    const post = api.requests.find((q) => q.method === "POST")!;
    expect(post.body).toMatchObject({ title: "Enviar proposta", customerId: "c1", dueDate: "2026-12-20" });
    const ev = audit.events.at(-1)!;
    expect(ev).toMatchObject({
      tool: "criar_tarefa",
      kind: "write",
      outcome: "success",
      userId: "ana",
      tenantId: "empresa-a",
    });
    expect(ev.requestId).toBeTruthy();
    await s.close();
  });

  it("operação crítica exige confirmação: sem código nada é executado", async () => {
    const audit = memoryAuditSink();
    const e = env();
    const s = await connect(e, await identityFor(e), buildApp(e, { audit }));
    const args = { cliente_id: "c2", status: "churned" };
    const r1 = await s.call("atualizar_cliente", args);
    expect(r1.structuredContent?.status).toBe("confirmacao_necessaria");
    expect(api.requests.filter((q) => q.method === "PATCH")).toHaveLength(0);
    expect(audit.events.at(-1)?.outcome).toBe("confirmation_required");

    const code = r1.structuredContent?.confirmacao as string;
    const wrong = await s.call("atualizar_cliente", {
      cliente_id: "c1",
      status: "churned",
      confirmacao: code,
    });
    expect(wrong.isError).toBe(true);
    expect(api.requests.filter((q) => q.method === "PATCH")).toHaveLength(0);

    const r2 = await s.call("atualizar_cliente", { ...args, confirmacao: code });
    expect(r2.isError).toBeFalsy();
    expect(api.data.customers.find((c) => c.id === "c2")?.status).toBe("churned");

    const reuse = await s.call("atualizar_cliente", { ...args, confirmacao: code });
    expect(reuse.isError).toBe(true);
    expect(api.requests.filter((q) => q.method === "PATCH")).toHaveLength(1);
    api.data.customers.find((c) => c.id === "c2")!.status = "active";
    await s.close();
  });

  it("código de confirmação de um usuário não serve para outro", async () => {
    const e = env();
    const app = buildApp(e);
    const s1 = await connect(e, await identityFor(e, { user: "ana" }), app);
    const s2 = await connect(e, await identityFor(e, { user: "bruno" }), app);
    const args = { tarefa_id: "t1", status: "cancelled" };
    const r1 = await s1.call("atualizar_tarefa", args);
    const r2 = await s2.call("atualizar_tarefa", { ...args, confirmacao: r1.structuredContent?.confirmacao });
    expect(r2.isError).toBe(true);
    expect(api.requests.filter((q) => q.method === "PATCH")).toHaveLength(0);
    await s1.close();
    await s2.close();
  });

  it("MCP_CONFIRM_ALL_WRITES exige confirmação em toda escrita", async () => {
    const e = testEnv({ SYSTEM_API_URL: api.url, MCP_CONFIRM_ALL_WRITES: "true" });
    const s = await connect(e, await identityFor(e));
    const r = await s.call("criar_tarefa", { titulo: "Confirmar antes", cliente_id: "c1" });
    expect(r.structuredContent?.status).toBe("confirmacao_necessaria");
    expect(api.requests).toHaveLength(0);
    await s.close();
  });

  it("autorização é conferida também na execução e negações são auditadas", async () => {
    const { executeTool } = await import("../src/tools/registry.js");
    const { criarCliente } = await import("../src/tools/operacoes.js");
    const audit = memoryAuditSink();
    const e = env();
    const app = buildApp(e, { audit });
    const leitor = await identityFor(e, { roles: ["leitor"] });
    const r = await executeTool(criarCliente, { nome: "X" }, leitor, app.deps);
    expect(r.isError).toBe(true);
    expect((r.structuredContent as { erro: { codigo: string } }).erro.codigo).toBe("FORBIDDEN");
    expect(audit.events.at(-1)).toMatchObject({
      outcome: "denied",
      errorCode: "FORBIDDEN",
      tool: "criar_cliente",
    });
    expect(api.requests).toHaveLength(0);
  });

  it("auditoria mascara valores sensíveis nos parâmetros", async () => {
    const { executeTool } = await import("../src/tools/registry.js");
    const { buscarClientes } = await import("../src/tools/consulta.js");
    const audit = memoryAuditSink();
    const e = env();
    const app = buildApp(e, { audit });
    await executeTool(
      buscarClientes,
      { busca: "a", token: "nao-pode-aparecer" },
      await identityFor(e),
      app.deps,
    );
    expect(JSON.stringify(audit.events)).not.toContain("nao-pode-aparecer");
  });
});
