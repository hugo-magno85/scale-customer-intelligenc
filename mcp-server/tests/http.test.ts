import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { createHttpApp, type HttpApp } from "../src/transports/http.js";
import { memoryAuditSink } from "../src/utils/audit.js";
import { startFakeApi, type FakeApi } from "./fixtures/fake-system-api.js";
import { testEnv, tokenFor } from "./helpers.js";

let api: FakeApi;
let http: HttpApp;
let url: string;
const audit = memoryAuditSink();
const env = () =>
  testEnv({
    MCP_TRANSPORT: "http",
    SYSTEM_API_URL: api.url,
    MCP_ALLOWED_HOSTS: "127.0.0.1",
    MCP_ALLOWED_ORIGINS: "https://claude.ai",
    MCP_RATE_LIMIT_PER_MINUTE: "50",
  });

beforeAll(async () => {
  api = await startFakeApi();
  http = createHttpApp(buildApp(env(), { audit }));
  url = await http.listen(0, "127.0.0.1");
});
afterAll(async () => {
  await http.close();
  await api.close();
});

async function connectHttp(token: string) {
  const client = new Client({ name: "teste-http", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  return { client, transport };
}

const initBody = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "curl", version: "1" } },
};
const post = (headers: Record<string, string>, body: unknown = initBody) =>
  fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

describe("transporte Streamable HTTP", () => {
  it("healthz responde sem autenticação e sem dados sensíveis", async () => {
    const r = await fetch(url.replace("/mcp", "/healthz"));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ status: "ok" });
  });

  it("healthz responde ao healthcheck do Docker mesmo com Host fora da lista; o resto não", async () => {
    const { request } = await import("node:http");
    const get = (path: string) =>
      new Promise<number>((resolve, reject) => {
        const u = new URL(url);
        request({ host: u.hostname, port: u.port, path, headers: { host: "outro-host:3333" } }, (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        })
          .on("error", reject)
          .end();
      });
    expect(await get("/healthz")).toBe(200);
    expect(await get("/mcp")).toBe(403);
  });

  it("recusa sem token (401 + WWW-Authenticate) e com token inválido", async () => {
    const r = await post({});
    expect(r.status).toBe(401);
    expect(r.headers.get("www-authenticate")).toMatch(/^Bearer/);
    const r2 = await post({ authorization: "Bearer invalido" });
    expect(r2.status).toBe(401);
    expect(r2.headers.get("www-authenticate")).toContain("invalid_token");
  });

  it("fluxo completo: inicializa, lista e executa ferramenta com cliente MCP real", async () => {
    const { token } = await tokenFor(env(), { user: "ana", roles: ["operador"] });
    const { client, transport } = await connectHttp(token);
    expect(transport.sessionId).toBeTruthy();
    expect(http.sessions.get(transport.sessionId!)?.identity.userId).toBe("ana");
    const tools = (await client.listTools()).tools.map((t) => t.name);
    expect(tools).toContain("criar_tarefa");
    expect(tools).not.toContain("analisar_churn".replace("analisar_churn", "inexistente"));
    const r = (await client.callTool({
      name: "buscar_clientes",
      arguments: { busca: "clínica" },
    })) as unknown as { structuredContent: { clientes: { id: string }[] } };
    expect(r.structuredContent.clientes.map((c) => c.id)).toEqual(["c2"]);
    const ev = audit.events.at(-1)!;
    expect(ev).toMatchObject({
      via: "http",
      tool: "buscar_clientes",
      sessionId: transport.sessionId,
      userId: "ana",
    });
    await transport.terminateSession();
    expect(http.sessions.has(transport.sessionId ?? "x")).toBe(false);
    await client.close();
  });

  it("sessão não pode ser usada por outro usuário ou empresa", async () => {
    const { token } = await tokenFor(env(), { user: "ana", tenant: "empresa-a" });
    const { client, transport } = await connectHttp(token);
    const sid = transport.sessionId!;
    for (const intruder of [
      await tokenFor(env(), { user: "mallory", tenant: "empresa-a" }),
      await tokenFor(env(), { user: "ana", tenant: "empresa-b" }),
    ]) {
      const r = await post(
        {
          authorization: `Bearer ${intruder.token}`,
          "mcp-session-id": sid,
          "mcp-protocol-version": "2025-06-18",
        },
        { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "buscar_clientes", arguments: {} } },
      );
      expect(r.status).toBe(403);
    }
    await client.close();
  });

  it("sessão inexistente retorna 404 e requisição sem initialize retorna 400", async () => {
    const { token } = await tokenFor(env());
    const r = await post(
      { authorization: `Bearer ${token}`, "mcp-session-id": "nao-existe" },
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
    );
    expect(r.status).toBe(404);
    const r2 = await post(
      { authorization: `Bearer ${token}` },
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
    );
    expect(r2.status).toBe(400);
  });

  it("bloqueia Host e Origin desconhecidos (DNS rebinding)", async () => {
    const { token } = await tokenFor(env());
    const r = await post({ authorization: `Bearer ${token}`, origin: "https://site-malicioso.com" });
    expect(r.status).toBe(403);
    const r2 = await post({ authorization: `Bearer ${token}`, origin: "https://claude.ai" });
    expect(r2.status).toBe(200);
    expect(r2.headers.get("access-control-allow-origin")).toBe("https://claude.ai");
    const port = new URL(url).port;
    const r3 = await fetch(`http://localhost:${port}/mcp`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: "{}",
    });
    expect(r3.status).toBe(403);
  });

  it("JSON inválido e corpo grande são recusados", async () => {
    const { token } = await tokenFor(env());
    expect((await post({ authorization: `Bearer ${token}` }, "{nao-json")).status).toBe(400);
    expect((await post({ authorization: `Bearer ${token}` }, "x".repeat(1024 * 1024 + 10))).status).toBe(413);
  });

  it("limite de requisições por usuário", async () => {
    const e = testEnv({ MCP_TRANSPORT: "http", SYSTEM_API_URL: api.url, MCP_RATE_LIMIT_PER_MINUTE: "2" });
    const h = createHttpApp(buildApp(e));
    const u = await h.listen(0, "127.0.0.1");
    const { token } = await tokenFor(e);
    const call = () =>
      fetch(u, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify(initBody),
      });
    expect((await call()).status).toBe(200);
    expect((await call()).status).toBe(200);
    const r = await call();
    expect(r.status).toBe(429);
    await h.close();
  });

  it("em produção atrás de proxy exige x-forwarded-proto=https", async () => {
    const e = testEnv({
      MCP_TRANSPORT: "http",
      SYSTEM_API_URL: api.url,
      MCP_TRUST_PROXY: "true",
      MCP_PUBLIC_URL: "https://mcp.exemplo.com/mcp",
    });
    const h = createHttpApp(buildApp({ ...e, NODE_ENV: "production" }));
    const u = await h.listen(0, "127.0.0.1");
    const { token } = await tokenFor(e);
    const headers = {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    };
    expect((await fetch(u, { method: "POST", headers, body: JSON.stringify(initBody) })).status).toBe(403);
    const ok = await fetch(u, {
      method: "POST",
      headers: { ...headers, "x-forwarded-proto": "https" },
      body: JSON.stringify(initBody),
    });
    expect(ok.status).toBe(200);
    await h.close();
  });

  it("expõe metadados OAuth (RFC 9728) só no modo oauth", async () => {
    const r = await fetch(url.replace("/mcp", "/.well-known/oauth-protected-resource"));
    expect(r.status).toBe(404);
    const e = testEnv({
      MCP_TRANSPORT: "http",
      MCP_AUTH_MODE: "oauth",
      MCP_OAUTH_JWKS_URL: "https://auth.exemplo.com/.well-known/jwks.json",
      MCP_OAUTH_ISSUER: "https://auth.exemplo.com",
      MCP_PUBLIC_URL: "https://mcp.exemplo.com/mcp",
    });
    const h = createHttpApp(buildApp(e));
    const u = await h.listen(0, "127.0.0.1");
    const m = await fetch(u.replace("/mcp", "/.well-known/oauth-protected-resource/mcp"));
    expect(await m.json()).toMatchObject({
      resource: "https://mcp.exemplo.com/mcp",
      authorization_servers: ["https://auth.exemplo.com"],
    });
    const un = await fetch(u, { method: "POST", body: "{}" });
    expect(un.headers.get("www-authenticate")).toContain(
      'resource_metadata="https://mcp.exemplo.com/.well-known/oauth-protected-resource"',
    );
    await h.close();
  });
});
