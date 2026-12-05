import { createHash, randomBytes } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { createHttpApp, type HttpApp } from "../src/transports/http.js";
import { startFakeSci } from "./fixtures/fake-sci.js";
import { testEnv } from "./helpers.js";

const CALLBACK = "https://claude.ai/api/mcp/auth_callback";
let sci: Awaited<ReturnType<typeof startFakeSci>>;
let http: HttpApp;
let base = "";

beforeAll(async () => {
  sci = await startFakeSci();
  const port = 41000 + Math.floor(Math.random() * 2000);
  base = `http://127.0.0.1:${port}`;
  const env = testEnv({
    MCP_TRANSPORT: "http",
    MCP_LOGIN_PROVIDER: "scale-ci",
    MCP_PUBLIC_URL: `${base}/mcp`,
    SYSTEM_API_PROFILE: "scale-ci",
    SYSTEM_API_URL: sci.url,
    SYSTEM_API_KEY: undefined,
    SYSTEM_API_RETRIES: "0",
  });
  http = createHttpApp(buildApp(env, { dataDir: ":memory:" }));
  await http.listen(port, "127.0.0.1");
});
afterAll(async () => {
  await http.close();
  await sci.close();
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const j = async (r: Response) => (await r.json()) as Record<string, any>;
const form = (o: Record<string, string>) => new URLSearchParams(o).toString();
const post = (path: string, body: string, type = "application/x-www-form-urlencoded") =>
  fetch(`${base}${path}`, {
    method: "POST",
    headers: { "content-type": type, origin: base },
    body,
    redirect: "manual",
  });

async function register(redirect = CALLBACK) {
  const r = await post(
    "/oauth/register",
    JSON.stringify({ client_name: "Claude", redirect_uris: [redirect] }),
    "application/json",
  );
  return {
    status: r.status,
    body: (await r.json()) as { client_id: string; token_endpoint_auth_method: string },
  };
}

/** Fluxo completo como o Claude faz: registro, authorize, login, (empresa), consentimento, código, token. */
async function connect(email: string, password: string, opts: { tenant?: string; redirect?: string } = {}) {
  const redirect = opts.redirect ?? CALLBACK;
  const { body: client } = await register(redirect);
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const q = new URLSearchParams({
    response_type: "code",
    client_id: client.client_id,
    redirect_uri: redirect,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state: "xyz",
  });
  const page = await (await fetch(`${base}/oauth/authorize?${q}`)).text();
  const flow = /name="flow" value="([^"]+)"/.exec(page)![1]!;
  let r = await post("/oauth/authorize", form({ flow, action: "login", email, password }));
  let html = await r.text();
  if (opts.tenant) {
    r = await post("/oauth/authorize", form({ flow, action: "choose", tenant: opts.tenant }));
    html = await r.text();
  }
  if (r.status !== 200 || !html.includes('value="approve"'))
    return { stage: "consent", status: r.status, html, client, verifier };
  r = await post("/oauth/authorize", form({ flow, action: "approve" }));
  if (r.status !== 302) return { stage: "approve", status: r.status, html: await r.text(), client, verifier };
  const loc = new URL(r.headers.get("location")!);
  return {
    stage: "done",
    status: 302,
    loc,
    consentHtml: html,
    client,
    verifier,
    code: loc.searchParams.get("code")!,
  };
}

async function exchange(clientId: string, code: string, verifier: string, redirect = CALLBACK) {
  const r = await post(
    "/oauth/token",
    form({
      grant_type: "authorization_code",
      client_id: clientId,
      code,
      code_verifier: verifier,
      redirect_uri: redirect,
    }),
  );
  return { status: r.status, body: (await r.json()) as Record<string, string | number> };
}

async function mcp(token: string) {
  const client = new Client({ name: "claude-teste", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
    }),
  );
  return client;
}

describe("descoberta OAuth (como o Claude encontra o login)", () => {
  it("401 aponta para os metadados do recurso, que apontam para este servidor de autorização", async () => {
    const r = await fetch(`${base}/mcp`, { method: "POST", body: "{}" });
    expect(r.status).toBe(401);
    expect(r.headers.get("www-authenticate")).toContain(
      `resource_metadata="${base}/.well-known/oauth-protected-resource"`,
    );
    const prm = await (await fetch(`${base}/.well-known/oauth-protected-resource`)).json();
    expect(prm).toMatchObject({ resource: `${base}/mcp`, authorization_servers: [base] });
    const as = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json();
    expect(as).toMatchObject({
      issuer: base,
      registration_endpoint: `${base}/oauth/register`,
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
    });
  });

  it("registro dinâmico aceita os callbacks do Claude e loopback; recusa outros", async () => {
    const ok = await register();
    expect(ok.status).toBe(201);
    expect(ok.body.token_endpoint_auth_method).toBe("none");
    expect((await register("http://localhost:3118/callback")).status).toBe(201);
    expect((await register("https://site-malicioso.com/cb")).status).toBe(400);
  });

  it("authorize sem PKCE S256 volta erro ao Claude; cliente/redirect inválido não redireciona", async () => {
    const { body: c } = await register();
    const r = await fetch(
      `${base}/oauth/authorize?${new URLSearchParams({ response_type: "code", client_id: c.client_id, redirect_uri: CALLBACK })}`,
      { redirect: "manual" },
    );
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toContain("error=invalid_request");
    const r2 = await fetch(
      `${base}/oauth/authorize?${new URLSearchParams({ response_type: "code", client_id: c.client_id, redirect_uri: "https://evil.com/cb", code_challenge: "a".repeat(43), code_challenge_method: "S256" })}`,
      { redirect: "manual" },
    );
    expect(r2.status).toBe(400);
  });
});

describe("login com a conta do Scale", () => {
  let adminToken = "";
  let adminRefresh = "";

  it("senha errada não passa", async () => {
    const r = await connect("ana@a.com", "errada");
    expect(r.stage).toBe("consent");
    expect(r.status).toBe(401);
    expect(r.html).toContain("E-mail ou senha inválidos");
  });

  it("usuário comum não ativa o conector de uma empresa ainda não ativada", async () => {
    const r = await connect("ivo@a.com", "senha-do-ivo");
    expect(r.status).toBe(403);
    expect(r.html).toContain("ainda não foi ativado");
    expect(sci.keys.size).toBe(0);
  });

  it("admin autoriza, a chave da empresa é criada e o Claude recebe o código", async () => {
    const r = await connect("ana@a.com", "senha-da-ana");
    expect(r.stage).toBe("done");
    expect(r.consentHtml).toContain("Primeira conexão desta empresa");
    expect(r.consentHtml).toContain("claude.ai");
    expect(r.loc!.origin + r.loc!.pathname).toBe(CALLBACK);
    expect(r.loc!.searchParams.get("state")).toBe("xyz");
    expect(r.loc!.searchParams.get("iss")).toBe(base);
    expect(sci.keys.size).toBe(1);
    const key = [...sci.keys.values()][0]!;
    expect(key.permissions).not.toContain("users.manage");
    expect(key.permissions).not.toContain("integrations.manage");
    // sessão do login foi encerrada no Scale (senha não fica guardada, sessão não fica aberta)
    expect(sci.sessions.size).toBe(0);

    const bad = await exchange(r.client.client_id, r.code!, randomBytes(32).toString("base64url"));
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe("invalid_grant");
    const r2 = await connect("ana@a.com", "senha-da-ana");
    const t = await exchange(r2.client.client_id, r2.code!, r2.verifier);
    expect(t.status).toBe(200);
    expect(t.body.token_type).toBe("Bearer");
    adminToken = String(t.body.access_token);
    adminRefresh = String(t.body.refresh_token);
    expect((await exchange(r2.client.client_id, r2.code!, r2.verifier)).body.error).toBe("invalid_grant");
    expect(sci.keys.size).toBe(1); // segunda conexão reaproveita a chave
  });

  it("com o token, o Claude usa as ferramentas com os dados reais da empresa", async () => {
    const c = await mcp(adminToken);
    const names = (await c.listTools()).tools.map((t) => t.name);
    expect(names).toContain("criar_tarefa");
    const r = (await c.callTool({ name: "buscar_clientes", arguments: {} })) as unknown as {
      structuredContent: { clientes: { id: string }[] };
    };
    expect(r.structuredContent.clientes.map((x) => x.id)).toEqual(["c-a1"]);
    const call = sci.log.filter((l) => l.path === "/v1/customers").at(-1)!;
    expect(call.auth).toBe("sci_svc_");
    expect(call.acting).toBe("aaaaaaaa-0000-4000-8000-000000000001");
    expect(call.tenant).toBe(sci.TA);
    await c.close();
  });

  it("depois de ativado, usuário comum conecta com as próprias permissões (sem escrita)", async () => {
    const r = await connect("ivo@a.com", "senha-do-ivo");
    expect(r.stage).toBe("done");
    expect(r.consentHtml).not.toContain("Primeira conexão");
    const t = await exchange(r.client.client_id, r.code!, r.verifier);
    const c = await mcp(String(t.body.access_token));
    const names = (await c.listTools()).tools.map((x) => x.name);
    expect(names).toContain("buscar_clientes");
    expect(names.some((n) => n.startsWith("criar_") || n.startsWith("atualizar_"))).toBe(false);
    await c.close();
  });

  it("quem está em duas empresas escolhe a empresa e só vê os dados dela", async () => {
    const r = await connect("duo@x.com", "senha-do-duo", { tenant: sci.TB });
    expect(r.stage).toBe("done");
    const t = await exchange(r.client.client_id, r.code!, r.verifier);
    const c = await mcp(String(t.body.access_token));
    const res = (await c.callTool({ name: "buscar_clientes", arguments: {} })) as unknown as {
      structuredContent: { clientes: { id: string }[] };
    };
    expect(res.structuredContent.clientes.map((x) => x.id)).toEqual(["c-b1"]);
    await c.close();
  });

  it("Claude Code: loopback com porta diferente da registrada é aceito", async () => {
    const r = await connect("ana@a.com", "senha-da-ana", { redirect: "http://127.0.0.1:5555/callback" });
    expect(r.stage).toBe("done");
  });

  it("refresh é rotativo: o antigo deixa de valer", async () => {
    const { body: c } = await register();
    void c;
    // refresh precisa ser do mesmo cliente
    const wrong = await post(
      "/oauth/token",
      form({ grant_type: "refresh_token", client_id: c.client_id, refresh_token: adminRefresh }),
    );
    expect((await j(wrong)).error).toBe("invalid_grant");
  });

  it("refresh renova e a revogação da chave no Scale desconecta a empresa", async () => {
    const r = await connect("ana@a.com", "senha-da-ana");
    const t = await exchange(r.client.client_id, r.code!, r.verifier);
    const r1 = await post(
      "/oauth/token",
      form({
        grant_type: "refresh_token",
        client_id: r.client.client_id,
        refresh_token: String(t.body.refresh_token),
      }),
    );
    const t1 = await j(r1);
    expect(r1.status).toBe(200);
    expect(t1.refresh_token).not.toBe(t.body.refresh_token);
    const reuse = await post(
      "/oauth/token",
      form({
        grant_type: "refresh_token",
        client_id: r.client.client_id,
        refresh_token: String(t.body.refresh_token),
      }),
    );
    expect((await j(reuse)).error).toBe("invalid_grant");

    sci.revokeAllKeys(); // admin clicou em Revogar no Scale
    const c = await mcp(String(t1.access_token));
    const res = (await c.callTool({ name: "buscar_clientes", arguments: {} })) as { isError?: boolean };
    expect(res.isError).toBe(true);
    await c.close();
    const after = await post(
      "/oauth/token",
      form({
        grant_type: "refresh_token",
        client_id: r.client.client_id,
        refresh_token: String(t1.refresh_token),
      }),
    );
    expect((await j(after)).error).toBe("invalid_grant");
    // usuário comum não consegue reativar; só um admin
    expect((await connect("ivo@a.com", "senha-do-ivo")).status).toBe(403);
    expect((await connect("ana@a.com", "senha-da-ana")).stage).toBe("done");
  });

  it("páginas de login não podem ser embutidas (clickjacking) e não ficam em cache", async () => {
    const { body: c } = await register();
    const q = new URLSearchParams({
      response_type: "code",
      client_id: c.client_id,
      redirect_uri: CALLBACK,
      code_challenge: "a".repeat(43),
      code_challenge_method: "S256",
    });
    const r = await fetch(`${base}/oauth/authorize?${q}`);
    expect(r.headers.get("x-frame-options")).toBe("DENY");
    expect(r.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(r.headers.get("cache-control")).toBe("no-store");
  });
});
