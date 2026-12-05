import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { SCOPES } from "../auth/permissions.js";
import { issueToken } from "../auth/tokens.js";
import { list, type Env } from "../config/env.js";
import { RateLimiter } from "../middleware/rate-limit.js";
import { AppError } from "../utils/errors.js";
import { errorFields, logger } from "../utils/logger.js";
import { errorBox, esc, hidden, page } from "./pages.js";
import { SciAccountClient, scopesFromPermissions, type SciMe, type SciMembership } from "./sci-login.js";
import type { OAuthStore } from "./store.js";

/**
 * Servidor de autorização OAuth 2.1 embutido no MCP, para o conector do Claude (navegador, Desktop,
 * celular e Claude Code). O usuário entra com e-mail e senha do Scale; o MCP nunca guarda a senha.
 *
 * - Descoberta: RFC 9728 (recurso protegido, servido pelo transporte) + RFC 8414 (este servidor).
 * - Registro dinâmico de cliente (RFC 7591) como cliente público; PKCE S256 obrigatório.
 * - Redirecionamentos aceitos: callbacks do Claude e loopback (porta livre), mais os configurados.
 * - Refresh token rotativo (uso único), guardado só como hash.
 * - Na primeira conexão de uma empresa, um admin autoriza explicitamente a criação da chave de serviço
 *   "Claude (conector MCP)", visível e revogável em Integrações no Scale.
 */
const CLAUDE_CALLBACKS = [
  "https://claude.ai/api/mcp/auth_callback",
  "https://claude.com/api/mcp/auth_callback",
];
const CODE_TTL_MS = 5 * 60_000;
const FLOW_TTL_MS = 10 * 60_000;
const MAX_BODY = 64 * 1024;

interface AuthorizeParams {
  clientId: string;
  redirectUri: string;
  state?: string;
  codeChallenge: string;
}
interface Flow {
  id: string;
  params: AuthorizeParams;
  clientName: string;
  createdAt: number;
  session?: string;
  me?: SciMe;
  tenantId?: string;
}
interface AuthCode {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  userId: string;
  tenantId: string;
  name: string;
  scopes: string[];
  expiresAt: number;
}

const isLoopback = (u: URL) =>
  u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1");

export class OAuthServer {
  readonly issuer: string;
  private flows = new Map<string, Flow>();
  private codes = new Map<string, AuthCode>();
  private loginLimiter: RateLimiter;
  private extraRedirects: string[];

  constructor(
    private readonly env: Env,
    private readonly store: OAuthStore,
    private readonly sci: SciAccountClient,
    private readonly now: () => number = () => Date.now(),
  ) {
    this.issuer = new URL(env.MCP_PUBLIC_URL!).origin;
    this.loginLimiter = new RateLimiter(10, now);
    this.extraRedirects = list(env.MCP_OAUTH_EXTRA_REDIRECT_URIS);
    setInterval(() => this.sweep(), 60_000).unref();
  }

  metadata() {
    return {
      issuer: this.issuer,
      authorization_endpoint: `${this.issuer}/oauth/authorize`,
      token_endpoint: `${this.issuer}/oauth/token`,
      registration_endpoint: `${this.issuer}/oauth/register`,
      revocation_endpoint: `${this.issuer}/oauth/revoke`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      revocation_endpoint_auth_methods_supported: ["none"],
      scopes_supported: Object.keys(SCOPES),
    };
  }

  /** Atende rotas OAuth; devolve false quando a rota não é deste módulo. */
  async handle(req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
    try {
      if (
        path === "/.well-known/oauth-authorization-server" ||
        path === "/.well-known/oauth-authorization-server/mcp"
      ) {
        if (req.method !== "GET") return (this.json(res, 405, { error: "method_not_allowed" }), true);
        this.json(res, 200, this.metadata());
        return true;
      }
      if (path === "/oauth/register" && req.method === "POST") return (await this.register(req, res), true);
      if (path === "/oauth/authorize" && req.method === "GET") return (this.authorizeGet(req, res), true);
      if (path === "/oauth/authorize" && req.method === "POST")
        return (await this.authorizePost(req, res), true);
      if (path === "/oauth/token" && req.method === "POST") return (await this.token(req, res), true);
      if (path === "/oauth/revoke" && req.method === "POST") return (await this.revoke(req, res), true);
      return false;
    } catch (e) {
      logger.error("erro no OAuth", errorFields(e));
      if (!res.headersSent) this.json(res, 500, { error: "server_error" });
      return true;
    }
  }

  // ----------------------------------------------------------------- registro
  private async register(req: IncomingMessage, res: ServerResponse) {
    let body: Record<string, unknown>;
    try {
      body = JSON.parse((await this.raw(req)) || "{}") as Record<string, unknown>;
    } catch {
      return this.json(res, 400, { error: "invalid_client_metadata", error_description: "JSON inválido" });
    }
    const uris = Array.isArray(body.redirect_uris)
      ? body.redirect_uris.filter((u): u is string => typeof u === "string")
      : [];
    if (!uris.length || uris.length > 10)
      return this.json(res, 400, {
        error: "invalid_redirect_uri",
        error_description: "Informe redirect_uris",
      });
    const bad = uris.find((u) => !this.allowedRedirect(u));
    if (bad) {
      logger.warn("registro OAuth recusado: redirect não permitido", { redirect: bad.slice(0, 200) });
      return this.json(res, 400, {
        error: "invalid_redirect_uri",
        error_description: "Endereço de retorno não permitido",
      });
    }
    const name =
      typeof body.client_name === "string" && body.client_name.trim()
        ? body.client_name.trim().slice(0, 80)
        : "Cliente MCP";
    const c = this.store.addClient(name, uris);
    logger.info("cliente OAuth registrado", { clientId: c.clientId, name });
    this.json(res, 201, {
      client_id: c.clientId,
      client_id_issued_at: Math.floor(new Date(c.createdAt).getTime() / 1000),
      client_name: c.name,
      redirect_uris: c.redirectUris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    });
  }

  private allowedRedirect(uri: string): boolean {
    let u: URL;
    try {
      u = new URL(uri);
    } catch {
      return false;
    }
    if (u.hash || u.username || u.password) return false;
    if (CLAUDE_CALLBACKS.includes(uri) || this.extraRedirects.includes(uri)) return true;
    return isLoopback(u);
  }

  /** Redirect pedido = registrado (loopback compara sem a porta, como o Claude Code exige). */
  private redirectMatches(registered: string[], requested: string) {
    if (registered.includes(requested)) return true;
    let r: URL;
    try {
      r = new URL(requested);
    } catch {
      return false;
    }
    if (!isLoopback(r)) return false;
    return registered.some((x) => {
      try {
        const u = new URL(x);
        return isLoopback(u) && u.hostname === r.hostname && u.pathname === r.pathname;
      } catch {
        return false;
      }
    });
  }

  // ------------------------------------------------------------- autorização
  private authorizeGet(req: IncomingMessage, res: ServerResponse) {
    const q = new URL(req.url ?? "/", "http://x").searchParams;
    const client = this.store.getClient(q.get("client_id") ?? "");
    const redirectUri = q.get("redirect_uri") ?? "";
    // Sem cliente ou redirect válidos, nunca redireciona (evita redirecionamento aberto).
    if (!client || !this.redirectMatches(client.redirectUris, redirectUri))
      return this.html(
        res,
        400,
        page(
          "Conexão inválida",
          `<h1>Conexão inválida</h1><p>O pedido de conexão não é válido ou expirou. Volte ao Claude e tente conectar de novo.</p>`,
        ),
      );
    const fail = (error: string, description: string) =>
      this.redirect(res, redirectUri, {
        error,
        error_description: description,
        state: q.get("state") ?? undefined,
      });
    if (q.get("response_type") !== "code") return fail("unsupported_response_type", "Use response_type=code");
    const challenge = q.get("code_challenge") ?? "";
    if (q.get("code_challenge_method") !== "S256" || !/^[A-Za-z0-9_-]{43,128}$/.test(challenge))
      return fail("invalid_request", "PKCE S256 obrigatório");
    const flow: Flow = {
      id: randomBytes(24).toString("base64url"),
      params: {
        clientId: client.clientId,
        redirectUri,
        state: q.get("state") ?? undefined,
        codeChallenge: challenge,
      },
      clientName: client.name,
      createdAt: this.now(),
    };
    this.flows.set(flow.id, flow);
    this.html(res, 200, this.loginPage(flow));
  }

  private async authorizePost(req: IncomingMessage, res: ServerResponse) {
    const f = new URLSearchParams(await this.raw(req));
    const flow = this.flows.get(f.get("flow") ?? "");
    if (!flow || this.now() - flow.createdAt > FLOW_TTL_MS) {
      if (flow) await this.endFlow(flow);
      return this.html(
        res,
        400,
        page(
          "Sessão expirada",
          `<h1>Sessão expirada</h1><p>Volte ao Claude e clique em conectar de novo.</p>`,
        ),
      );
    }
    const action = f.get("action");

    if (action === "deny") {
      await this.endFlow(flow);
      return this.redirect(res, flow.params.redirectUri, {
        error: "access_denied",
        error_description: "Acesso negado pelo usuário",
        state: flow.params.state,
      });
    }

    if (action === "login") {
      const email = (f.get("email") ?? "").trim().toLowerCase();
      const password = f.get("password") ?? "";
      const ip = this.clientIp(req);
      if (!this.loginLimiter.allow(ip))
        return this.html(res, 429, this.loginPage(flow, "Muitas tentativas. Aguarde um minuto.", email));
      if (!email || !password)
        return this.html(res, 400, this.loginPage(flow, "Informe e-mail e senha.", email));
      try {
        if (flow.session) await this.sci.logout(flow.session);
        flow.session = await this.sci.login(email, password);
        flow.me = await this.sci.me(flow.session);
      } catch (e) {
        flow.session = undefined;
        const msg = e instanceof AppError ? e.message : "Não foi possível entrar agora.";
        logger.warn("login do conector recusado", { ip, reason: msg });
        return this.html(res, 401, this.loginPage(flow, msg, email));
      }
      logger.info("login do conector", { userId: flow.me.id, tenants: flow.me.memberships.length });
      if (!flow.me.memberships.length) {
        await this.endFlow(flow);
        return this.html(
          res,
          403,
          page(
            "Sem empresa",
            `<h1>Sem empresa ativa</h1><p>Seu usuário não está ativo em nenhuma empresa no Scale.</p>`,
          ),
        );
      }
      if (flow.me.memberships.length === 1)
        return await this.consent(res, flow, flow.me.memberships[0]!.tenantId);
      return this.html(res, 200, this.choosePage(flow));
    }

    if (!flow.session || !flow.me) return this.html(res, 400, this.loginPage(flow, "Entre com sua conta."));

    if (action === "choose") return await this.consent(res, flow, f.get("tenant") ?? "");

    if (action === "approve") {
      const m = flow.me.memberships.find((x) => x.tenantId === flow.tenantId);
      if (!m) return this.html(res, 400, this.choosePage(flow, "Escolha a empresa."));
      try {
        let key = await this.usableKey(m.tenantId, flow.me.id);
        if (!key) {
          if (!m.permissions.includes("integrations.manage")) {
            await this.endFlow(flow);
            return this.html(res, 403, this.needAdminPage(m));
          }
          const created = await this.sci.createConnectorKey(flow.session, m.tenantId, m.permissions);
          this.store.setTenantKey({
            tenantId: m.tenantId,
            key: created.key,
            keyId: created.keyId,
            createdBy: flow.me.id,
          });
          logger.info("conector ativado para a empresa", {
            tenantId: m.tenantId,
            keyId: created.keyId,
            by: flow.me.id,
          });
          key = created.key;
        }
        const eff = await this.sci.meViaKey(key, m.tenantId, flow.me.id);
        const scopes = scopesFromPermissions(eff.membership.permissions);
        if (!scopes.length) {
          await this.endFlow(flow);
          return this.html(
            res,
            403,
            page(
              "Sem permissão",
              `<h1>Sem permissões</h1><p>Seu papel na empresa não permite usar o conector.</p>`,
            ),
          );
        }
        const code = randomBytes(32).toString("base64url");
        this.codes.set(code, {
          clientId: flow.params.clientId,
          redirectUri: flow.params.redirectUri,
          codeChallenge: flow.params.codeChallenge,
          userId: flow.me.id,
          tenantId: m.tenantId,
          name: flow.me.name,
          scopes,
          expiresAt: this.now() + CODE_TTL_MS,
        });
        const redirectUri = flow.params.redirectUri;
        const state = flow.params.state;
        await this.endFlow(flow);
        return this.redirect(res, redirectUri, { code, state, iss: this.issuer });
      } catch (e) {
        const msg = e instanceof AppError ? e.message : "Falha ao autorizar. Tente de novo.";
        logger.warn("autorização do conector falhou", { tenantId: m.tenantId, reason: msg });
        await this.endFlow(flow);
        return this.html(
          res,
          502,
          page(
            "Erro",
            `<h1>Não foi possível concluir</h1>${errorBox(msg)}<p>Volte ao Claude e tente de novo.</p>`,
          ),
        );
      }
    }
    return this.html(res, 400, this.loginPage(flow, "Ação inválida."));
  }

  /** Chave da empresa que ainda funciona (descarta a revogada/expirada). */
  private async usableKey(tenantId: string, userId: string): Promise<string | null> {
    const k = this.store.getTenantKey(tenantId);
    if (!k) return null;
    try {
      await this.sci.meViaKey(k.key, tenantId, userId);
      return k.key;
    } catch (e) {
      if (e instanceof AppError && e.code === "UNAUTHORIZED") {
        logger.warn("chave do conector inválida/revogada; será recriada por um admin", { tenantId });
        this.store.deleteTenantKey(tenantId);
        return null;
      }
      throw e;
    }
  }

  private async consent(res: ServerResponse, flow: Flow, tenantId: string) {
    const m = flow.me?.memberships.find((x) => x.tenantId === tenantId);
    if (!m) return this.html(res, 400, this.choosePage(flow, "Escolha a empresa."));
    flow.tenantId = tenantId;
    const hasKey = !!this.store.getTenantKey(tenantId);
    if (!hasKey && !m.permissions.includes("integrations.manage")) {
      await this.endFlow(flow);
      return this.html(res, 403, this.needAdminPage(m));
    }
    const host = new URL(flow.params.redirectUri).host;
    const can = scopesFromPermissions(m.permissions).map((s) => SCOPES[s as keyof typeof SCOPES]);
    const body = `<h1>Permitir acesso ao Claude?</h1>
<p><b>${esc(flow.clientName)}</b> (${esc(host)}) quer acessar o Scale como <b>${esc(flow.me!.name)}</b> na empresa <b>${esc(m.tenantName)}</b>.</p>
<div><small>O Claude poderá, com as suas permissões:</small><ul>${can.map((c) => `<li>${esc(c)}</li>`).join("")}</ul></div>
${
  hasKey
    ? ""
    : `<div class="note">Primeira conexão desta empresa: como administrador, você ativa o conector. Será criada a chave <b>“Claude (conector MCP)”</b> em Integrações → Chaves de serviço, que pode ser revogada a qualquer momento (desconecta todos).</div>`
}
<p><small>Alterações críticas sempre pedem sua confirmação no Claude. Você pode desconectar quando quiser.</small></p>
<form method="post" action="/oauth/authorize">${hidden(flow.id)}
<button class="btn" name="action" value="approve">Permitir</button>
<button class="btn ghost" name="action" value="deny">Cancelar</button></form>`;
    this.html(res, 200, page("Autorizar", body));
  }

  private loginPage(flow: Flow, error?: string, email = "") {
    return page(
      "Entrar",
      `<h1>Conectar ao Claude</h1><p>Entre com sua conta do Scale para conectar <b>${esc(flow.clientName)}</b>.</p>${errorBox(error)}
<form method="post" action="/oauth/authorize" autocomplete="on">${hidden(flow.id)}
<label for="email">E-mail</label><input id="email" name="email" type="email" required autocomplete="username" value="${esc(email)}">
<label for="password">Senha</label><input id="password" name="password" type="password" required autocomplete="current-password">
<button class="btn" name="action" value="login">Entrar</button>
<button class="btn ghost" name="action" value="deny" formnovalidate>Cancelar</button></form>
<p style="margin-top:14px"><small>Sua senha é enviada só ao Scale e não fica guardada no conector.</small></p>`,
    );
  }

  private choosePage(flow: Flow, error?: string) {
    const opts = flow
      .me!.memberships.map(
        (m, i) =>
          `<label class="opt"><input type="radio" name="tenant" value="${esc(m.tenantId)}" ${i === 0 ? "checked" : ""}> ${esc(m.tenantName)} <small>· ${esc(m.roleName)}</small></label>`,
      )
      .join("");
    return page(
      "Empresa",
      `<h1>Qual empresa?</h1><p>Olá, ${esc(flow.me!.name)}. Escolha a empresa que o Claude vai acessar.</p>${errorBox(error)}
<form method="post" action="/oauth/authorize">${hidden(flow.id)}${opts}
<button class="btn" name="action" value="choose">Continuar</button>
<button class="btn ghost" name="action" value="deny">Cancelar</button></form>`,
    );
  }

  private needAdminPage(m: SciMembership) {
    return page(
      "Conector não ativado",
      `<h1>Conector ainda não ativado</h1><p>O conector do Claude ainda não foi ativado para <b>${esc(m.tenantName)}</b>.</p>
<p>Peça a um administrador da empresa (quem gerencia integrações no Scale) para conectar o Claude uma vez. Depois disso, todos os usuários conseguem conectar com a própria conta.</p>`,
    );
  }

  /** Encerra a etapa de login e a sessão aberta no Scale (a sessão só existe durante o login). */
  private async endFlow(flow: Flow) {
    this.flows.delete(flow.id);
    const s = flow.session;
    flow.session = undefined;
    if (s) await this.sci.logout(s);
  }

  private sweep() {
    const t = this.now();
    for (const f of this.flows.values()) if (t - f.createdAt > FLOW_TTL_MS) void this.endFlow(f);
    for (const [k, c] of this.codes) if (c.expiresAt < t) this.codes.delete(k);
    this.store.purgeExpired(t);
  }

  // -------------------------------------------------------------------- token
  private async token(req: IncomingMessage, res: ServerResponse) {
    const f = new URLSearchParams(await this.raw(req));
    const grant = f.get("grant_type");
    const clientId = f.get("client_id") ?? "";
    const bad = (error: string, description: string, status = 400) =>
      this.json(res, status, { error, error_description: description });
    if (!this.store.getClient(clientId)) return bad("invalid_client", "Cliente desconhecido", 401);

    if (grant === "authorization_code") {
      const codeValue = f.get("code") ?? "";
      const code = this.codes.get(codeValue);
      this.codes.delete(codeValue); // uso único
      if (!code || code.expiresAt < this.now()) return bad("invalid_grant", "Código inválido ou expirado");
      if (code.clientId !== clientId) return bad("invalid_grant", "Código de outro cliente");
      if ((f.get("redirect_uri") ?? code.redirectUri) !== code.redirectUri)
        return bad("invalid_grant", "redirect_uri diferente");
      const verifier = f.get("code_verifier") ?? "";
      const challenge = createHash("sha256").update(verifier).digest("base64url");
      if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || !safeEq(challenge, code.codeChallenge))
        return bad("invalid_grant", "PKCE inválido");
      return this.json(
        res,
        200,
        await this.tokens(clientId, code.userId, code.tenantId, code.name, code.scopes),
      );
    }

    if (grant === "refresh_token") {
      const presented = f.get("refresh_token") ?? "";
      const rec = this.store.takeRefresh(presented, this.now());
      if (!rec || rec.clientId !== clientId)
        return bad("invalid_grant", "Refresh token inválido ou expirado");
      const k = this.store.getTenantKey(rec.tenantId);
      if (!k) return bad("invalid_grant", "Conector desativado para esta empresa");
      try {
        const eff = await this.sci.meViaKey(k.key, rec.tenantId, rec.userId);
        const scopes = scopesFromPermissions(eff.membership.permissions);
        if (!scopes.length) return bad("invalid_grant", "Sem permissões");
        return this.json(
          res,
          200,
          await this.tokens(clientId, rec.userId, rec.tenantId, eff.me.name, scopes, rec.expiresAt),
        );
      } catch (e) {
        if (e instanceof AppError && (e.code === "UNAUTHORIZED" || e.code === "FORBIDDEN")) {
          if (e.code === "UNAUTHORIZED") this.store.deleteTenantKey(rec.tenantId);
          return bad("invalid_grant", "Acesso ao Scale revogado");
        }
        this.store.restoreRefresh(presented, rec);
        return bad("temporarily_unavailable", "Scale indisponível; tente de novo", 503);
      }
    }
    return bad("unsupported_grant_type", "Use authorization_code ou refresh_token");
  }

  private async tokens(
    clientId: string,
    userId: string,
    tenantId: string,
    name: string,
    scopes: string[],
    refreshUntil?: number,
  ) {
    const ttlMin = this.env.MCP_ACCESS_TOKEN_TTL_MINUTES;
    const { token } = await issueToken(this.env, { userId, tenantId, name, scopes, expiresIn: `${ttlMin}m` });
    const refresh = this.store.addRefresh({
      clientId,
      userId,
      tenantId,
      name,
      // a renovação não estende a validade máxima do login
      expiresAt: refreshUntil ?? this.now() + this.env.MCP_REFRESH_TOKEN_TTL_DAYS * 86_400_000,
    });
    return {
      access_token: token,
      token_type: "Bearer",
      expires_in: ttlMin * 60,
      refresh_token: refresh,
      scope: scopes.join(" "),
    };
  }

  private async revoke(req: IncomingMessage, res: ServerResponse) {
    const f = new URLSearchParams(await this.raw(req));
    const t = f.get("token");
    if (t) this.store.revokeRefresh(t);
    res.writeHead(200, { "cache-control": "no-store" }).end();
  }

  // ------------------------------------------------------------------ helpers
  private clientIp(req: IncomingMessage) {
    const xff = req.headers["x-forwarded-for"];
    if (this.env.MCP_TRUST_PROXY && typeof xff === "string") return xff.split(",")[0]!.trim();
    return req.socket.remoteAddress ?? "?";
  }

  private raw(req: IncomingMessage): Promise<string> {
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => {
        size += c.length;
        if (size > MAX_BODY) reject(new AppError("VALIDATION", "Corpo grande demais"));
        else chunks.push(c);
      });
      req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
      req.on("error", reject);
    });
  }

  private json(res: ServerResponse, status: number, body: unknown) {
    res.writeHead(status, {
      "content-type": "application/json",
      "cache-control": "no-store",
      pragma: "no-cache",
    });
    res.end(JSON.stringify(body));
  }

  private html(res: ServerResponse, status: number, body: string) {
    res.writeHead(status, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "content-security-policy":
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https: http://localhost:* http://127.0.0.1:*; frame-ancestors 'none'; base-uri 'none'",
      "x-frame-options": "DENY",
      "referrer-policy": "no-referrer",
    });
    res.end(body);
  }

  private redirect(res: ServerResponse, uri: string, params: Record<string, string | undefined>) {
    const u = new URL(uri);
    for (const [k, v] of Object.entries(params)) if (v !== undefined) u.searchParams.set(k, v);
    res.writeHead(302, { location: u.toString(), "cache-control": "no-store" }).end();
  }
}

function safeEq(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
