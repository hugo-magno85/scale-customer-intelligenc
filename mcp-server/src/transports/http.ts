import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import https from "node:https";
import type { AddressInfo } from "node:net";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import type { AppContext } from "../app.js";
import { SCOPES } from "../auth/permissions.js";
import { list } from "../config/env.js";
import { RateLimiter } from "../middleware/rate-limit.js";
import { SERVER_INFO, createMcpServer } from "../server.js";
import type { Identity } from "../types/identity.js";
import { AppError } from "../utils/errors.js";
import { errorFields, logger } from "../utils/logger.js";

const MAX_BODY = 1024 * 1024;
const MCP_PATH = "/mcp";
const PRM_PATH = "/.well-known/oauth-protected-resource";

interface Session {
  transport: StreamableHTTPServerTransport;
  server: McpServer;
  identity: Identity;
  lastSeen: number;
}

export interface HttpApp {
  server: http.Server | https.Server;
  sessions: Map<string, Session>;
  listen(port?: number, host?: string): Promise<string>;
  close(): Promise<void>;
}

/**
 * Transporte Streamable HTTP para uso remoto. Cada sessão MCP pertence a um usuário/empresa:
 * toda requisição é autenticada e precisa vir do mesmo usuário e empresa que abriu a sessão.
 */
export function createHttpApp(app: AppContext, opts: { now?: () => number } = {}): HttpApp {
  const env = app.env;
  const now = opts.now ?? (() => Date.now());
  const sessions = new Map<string, Session>();
  const limiter = new RateLimiter(env.MCP_RATE_LIMIT_PER_MINUTE, now);
  const allowedHosts = list(env.MCP_ALLOWED_HOSTS).map((h) => h.toLowerCase());
  const allowedOrigins = list(env.MCP_ALLOWED_ORIGINS);
  // As páginas de login do conector enviam formulários a partir da própria origem.
  if (app.oauth) allowedOrigins.push(app.oauth.issuer);
  const ttlMs = env.MCP_SESSION_TTL_MINUTES * 60_000;
  const requireHttps = env.NODE_ENV === "production";
  const tls = env.MCP_TLS_CERT_FILE && env.MCP_TLS_KEY_FILE;

  const baseUrl = () => (env.MCP_PUBLIC_URL ? new URL(env.MCP_PUBLIC_URL).origin : undefined);
  const wwwAuthenticate = (error?: string) => {
    const parts = [`Bearer realm="${SERVER_INFO.name}"`];
    if (error) parts.push(`error="${error}"`);
    const base = baseUrl();
    if (base) parts.push(`resource_metadata="${base}${PRM_PATH}"`);
    return parts.join(", ");
  };

  function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
    if (res.headersSent) return;
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...headers });
    res.end(JSON.stringify(body));
  }
  const rpcError = (
    res: ServerResponse,
    status: number,
    message: string,
    headers: Record<string, string> = {},
  ) => send(res, status, { jsonrpc: "2.0", error: { code: -32000, message }, id: null }, headers);

  function readBody(req: IncomingMessage): Promise<unknown> {
    return new Promise((resolve, reject) => {
      if (Number(req.headers["content-length"] ?? 0) > MAX_BODY)
        return reject(new AppError("VALIDATION", "Corpo da requisição excede 1 MB."));
      let size = 0;
      let done = false;
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => {
        size += c.length;
        if (done) return;
        if (size > MAX_BODY) {
          done = true;
          chunks.length = 0;
          reject(new AppError("VALIDATION", "Corpo da requisição excede 1 MB."));
        } else chunks.push(c);
      });
      req.on("end", () => {
        if (done) return;
        if (!chunks.length) return resolve(undefined);
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
        } catch {
          reject(new AppError("VALIDATION", "JSON inválido."));
        }
      });
      req.on("error", reject);
    });
  }

  async function authenticate(req: IncomingMessage): Promise<Identity> {
    const h = req.headers.authorization;
    const m = typeof h === "string" ? /^Bearer\s+(.+)$/i.exec(h.trim()) : null;
    if (!m?.[1])
      throw new AppError("UNAUTHORIZED", "Autenticação obrigatória (Authorization: Bearer <token>).");
    return app.verifier.verify(m[1], "http");
  }

  function closeSession(id: string, reason: string) {
    const s = sessions.get(id);
    if (!s) return;
    sessions.delete(id);
    void s.transport.close().catch(() => undefined);
    void s.server.close().catch(() => undefined);
    logger.info("sessão encerrada", {
      sessionId: id,
      reason,
      userId: s.identity.userId,
      tenantId: s.identity.tenantId,
    });
  }

  const sweeper = setInterval(() => {
    const t = now();
    for (const [id, s] of sessions) if (t - s.lastSeen > ttlMs) closeSession(id, "expirada");
  }, 60_000);
  sweeper.unref();

  async function handleMcp(req: IncomingMessage, res: ServerResponse) {
    let identity: Identity;
    try {
      identity = await authenticate(req);
    } catch (e) {
      const msg = e instanceof AppError ? e.message : "Token inválido.";
      logger.warn("autenticação recusada", { ip: req.socket.remoteAddress, reason: msg });
      return rpcError(res, 401, msg, {
        "www-authenticate": wwwAuthenticate(req.headers.authorization ? "invalid_token" : undefined),
      });
    }
    if (!limiter.allow(`${identity.tenantId}:${identity.userId}`))
      return rpcError(res, 429, "Limite de requisições por minuto atingido. Tente novamente em instantes.", {
        "retry-after": "60",
      });

    const sid = req.headers["mcp-session-id"];
    const sessionId = Array.isArray(sid) ? sid[0] : sid;
    let body: unknown;
    if (req.method === "POST") {
      try {
        body = await readBody(req);
      } catch (e) {
        const tooLarge = e instanceof AppError && e.message.includes("1 MB");
        // Corpo grande: responde e fecha a conexão (não continua lendo dados do cliente).
        if (tooLarge) res.once("finish", () => req.destroy());
        return rpcError(
          res,
          tooLarge ? 413 : 400,
          (e as Error).message,
          tooLarge ? { connection: "close" } : {},
        );
      }
    }

    if (sessionId) {
      const s = sessions.get(sessionId);
      if (!s) return rpcError(res, 404, "Sessão não encontrada ou expirada. Reinicie a conexão.");
      // A sessão pertence a quem a abriu: outro usuário ou outra empresa não pode usá-la.
      if (s.identity.userId !== identity.userId || s.identity.tenantId !== identity.tenantId) {
        logger.warn("tentativa de uso de sessão de outro usuário/empresa", {
          sessionId,
          owner: s.identity.userId,
          ownerTenant: s.identity.tenantId,
          userId: identity.userId,
          tenantId: identity.tenantId,
        });
        return rpcError(res, 403, "Esta sessão pertence a outro usuário.");
      }
      s.lastSeen = now();
      await s.transport.handleRequest(req, res, body);
      if (req.method === "DELETE") closeSession(sessionId, "encerrada pelo cliente");
      return;
    }

    if (req.method !== "POST" || !isInitializeRequest(body))
      return rpcError(res, 400, "Requisição sem sessão: envie primeiro um initialize.");
    if (sessions.size >= env.MCP_MAX_SESSIONS)
      return rpcError(res, 503, "Servidor no limite de sessões. Tente mais tarde.");

    let currentId: string | undefined;
    const server = createMcpServer(identity, app.deps, { sessionId: () => currentId });
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      onsessioninitialized: (id) => {
        currentId = id;
        sessions.set(id, { transport, server, identity, lastSeen: now() });
        logger.info("sessão iniciada", {
          sessionId: id,
          userId: identity.userId,
          tenantId: identity.tenantId,
        });
      },
    });
    transport.onclose = () => {
      if (currentId && sessions.has(currentId)) closeSession(currentId, "transporte fechado");
    };
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  }

  function protectedResourceMetadata(res: ServerResponse) {
    const resource = env.MCP_PUBLIC_URL;
    const authServer = app.oauth?.issuer ?? env.MCP_OAUTH_AUTHORIZATION_SERVER ?? env.MCP_OAUTH_ISSUER;
    if ((env.MCP_AUTH_MODE !== "oauth" && !app.oauth) || !resource || !authServer)
      return send(res, 404, { error: "OAuth não configurado neste servidor (modo token)." });
    send(res, 200, {
      resource,
      authorization_servers: [authServer],
      scopes_supported: Object.keys(SCOPES),
      bearer_methods_supported: ["header"],
      resource_name: SERVER_INFO.name,
    });
  }

  const handler = async (req: IncomingMessage, res: ServerResponse) => {
    const started = now();
    const url = new URL(req.url ?? "/", "http://localhost");
    res.setHeader("x-content-type-options", "nosniff");
    try {
      // Saúde: sem dados sensíveis e sem checar Host, para o healthcheck do Docker (127.0.0.1) passar.
      if (url.pathname === "/healthz" && (req.method === "GET" || req.method === "HEAD"))
        return send(res, 200, { status: "ok" });

      // Proteção contra DNS rebinding: Host e Origin precisam ser conhecidos.
      const host = (req.headers.host ?? "").toLowerCase();
      if (
        allowedHosts.length &&
        !allowedHosts.includes(host) &&
        !allowedHosts.includes(host.split(":")[0] ?? "")
      )
        return rpcError(res, 403, "Host não permitido.");
      const origin = req.headers.origin;
      if (origin && !allowedOrigins.includes(origin)) return rpcError(res, 403, "Origem não permitida.");
      if (origin) {
        res.setHeader("access-control-allow-origin", origin);
        res.setHeader("vary", "Origin");
        res.setHeader("access-control-expose-headers", "mcp-session-id, www-authenticate");
      }
      if (req.method === "OPTIONS") {
        res.writeHead(204, {
          "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
          "access-control-allow-headers":
            "authorization, content-type, mcp-session-id, mcp-protocol-version, last-event-id",
          "access-control-max-age": "600",
        });
        return res.end();
      }

      // HTTPS obrigatório em produção (TLS direto ou proxy que informa x-forwarded-proto).
      if (requireHttps && !tls) {
        const proto = String(req.headers["x-forwarded-proto"] ?? "")
          .split(",")[0]
          ?.trim();
        if (!env.MCP_TRUST_PROXY || proto !== "https") return rpcError(res, 403, "Use HTTPS.");
      }

      if (url.pathname === PRM_PATH || url.pathname === `${PRM_PATH}${MCP_PATH}`)
        return protectedResourceMetadata(res);
      if (app.oauth && (await app.oauth.handle(req, res, url.pathname))) return;
      if (url.pathname !== MCP_PATH) return send(res, 404, { error: "Não encontrado." });
      if (!["GET", "POST", "DELETE"].includes(req.method ?? ""))
        return rpcError(res, 405, "Método não permitido.", { allow: "GET, POST, DELETE" });
      await handleMcp(req, res);
    } catch (e) {
      logger.error("erro no transporte HTTP", errorFields(e));
      rpcError(res, 500, "Erro interno do servidor.");
    } finally {
      logger.debug("http", {
        method: req.method,
        path: url.pathname,
        status: res.statusCode,
        ms: now() - started,
      });
    }
  };

  const server = tls
    ? https.createServer(
        { cert: readFileSync(env.MCP_TLS_CERT_FILE!), key: readFileSync(env.MCP_TLS_KEY_FILE!) },
        (q, r) => void handler(q, r),
      )
    : http.createServer((q, r) => void handler(q, r));
  server.requestTimeout = 120_000;
  server.headersTimeout = 30_000;

  return {
    server,
    sessions,
    listen(port = env.MCP_PORT, host = env.MCP_HOST) {
      return new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, host, () => {
          const a = server.address() as AddressInfo;
          const url = `${tls ? "https" : "http"}://${a.address.includes(":") ? `[${a.address}]` : a.address}:${a.port}${MCP_PATH}`;
          resolve(url);
        });
      });
    },
    async close() {
      clearInterval(sweeper);
      for (const id of [...sessions.keys()]) closeSession(id, "servidor encerrando");
      server.closeAllConnections?.();
      await new Promise<void>((r) => server.close(() => r()));
      app.store?.close();
    },
  };
}
