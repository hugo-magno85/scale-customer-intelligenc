import { AppError } from "../utils/errors.js";
import { errorFields, logger } from "../utils/logger.js";
import type { CallContext } from "./adapter.js";

export interface HttpClientOptions {
  baseUrl: string;
  /** Credencial fixa ou resolvida por empresa (login com conta: uma chave de serviço por tenant). */
  apiKey?: string | ((c: CallContext) => Promise<string | undefined>);
  /** Chamado quando a API recusa a credencial (401), para descartar uma chave revogada. */
  onUnauthorized?: (c: CallContext) => void;
  tenantHeader: string;
  timeoutMs: number;
  retries: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

export type Query = Record<string, string | number | boolean | undefined | null>;

/**
 * Cliente REST do sistema integrado.
 * - Envia a empresa do token no cabeçalho de tenant e o usuário em `x-acting-user-id`.
 * - Timeout por requisição; novas tentativas só para leituras (GET) em falha de rede, timeout, 429 e 5xx.
 * - Converte erros HTTP em AppError com mensagem segura (sem corpo bruto, cabeçalhos ou credenciais).
 */
export class HttpClient {
  private readonly f: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  constructor(private readonly o: HttpClientOptions) {
    this.f = o.fetchImpl ?? fetch;
    this.sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  get<T>(c: CallContext, path: string, query?: Query) {
    return this.request<T>(c, "GET", path, { query });
  }
  post<T>(c: CallContext, path: string, body: unknown) {
    return this.request<T>(c, "POST", path, { body });
  }
  patch<T>(c: CallContext, path: string, body: unknown) {
    return this.request<T>(c, "PATCH", path, { body });
  }
  put<T>(c: CallContext, path: string, body: unknown) {
    return this.request<T>(c, "PUT", path, { body });
  }

  url(path: string, query?: Query): URL {
    const base = this.o.baseUrl.endsWith("/") ? this.o.baseUrl : `${this.o.baseUrl}/`;
    const u = new URL(path.replace(/^\//, ""), base);
    if (!u.href.startsWith(base)) throw new AppError("VALIDATION", "Caminho de API inválido.");
    for (const [k, v] of Object.entries(query ?? {}))
      if (v !== undefined && v !== null && v !== "") u.searchParams.set(k, String(v));
    return u;
  }

  async request<T>(
    c: CallContext,
    method: string,
    path: string,
    opts: { query?: Query; body?: unknown } = {},
  ): Promise<T> {
    const url = this.url(path, opts.query);
    const idempotent = method === "GET";
    const apiKey = typeof this.o.apiKey === "function" ? await this.o.apiKey(c) : this.o.apiKey;
    const attempts = idempotent ? this.o.retries + 1 : 1;
    let last: AppError | null = null;
    for (let i = 0; i < attempts; i++) {
      if (i > 0) await this.sleep(Math.min(250 * 2 ** (i - 1), 2000));
      const started = Date.now();
      const timeout = AbortSignal.timeout(this.o.timeoutMs);
      const signal = c.signal ? AbortSignal.any([c.signal, timeout]) : timeout;
      let res: Response;
      try {
        res = await this.f(url, {
          method,
          signal,
          headers: {
            accept: "application/json",
            ...(opts.body !== undefined ? { "content-type": "application/json" } : {}),
            ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
            [this.o.tenantHeader]: c.identity.tenantId,
            "x-acting-user-id": c.identity.userId,
            "x-request-id": c.requestId,
          },
          body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        });
      } catch (e) {
        const isTimeout = timeout.aborted;
        last = isTimeout
          ? new AppError("TIMEOUT", `A API do sistema não respondeu em ${this.o.timeoutMs} ms.`, undefined, e)
          : c.signal?.aborted
            ? new AppError("INTERNAL", "Operação cancelada pelo cliente.", undefined, e)
            : new AppError("UPSTREAM", "Não foi possível conectar à API do sistema.", undefined, e);
        logger.warn("api do sistema: falha de conexão", {
          requestId: c.requestId,
          method,
          path: url.pathname,
          attempt: i + 1,
          ...errorFields(e),
        });
        if (c.signal?.aborted) break;
        continue;
      }
      logger.debug("api do sistema", {
        requestId: c.requestId,
        method,
        path: url.pathname,
        status: res.status,
        ms: Date.now() - started,
      });
      if (res.ok) return (await this.parse(res)) as T;
      if (res.status === 401) this.o.onUnauthorized?.(c);
      const err = await this.toError(res);
      last = err;
      const retryable = res.status === 429 || res.status >= 500;
      if (!retryable) break;
    }
    throw last ?? new AppError("UPSTREAM", "Falha na API do sistema.");
  }

  private async parse(res: Response): Promise<unknown> {
    if (res.status === 204) return null;
    const text = await res.text();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch (e) {
      throw new AppError(
        "UPSTREAM",
        "A API do sistema respondeu em formato inesperado (não JSON).",
        undefined,
        e,
      );
    }
  }

  private async toError(res: Response): Promise<AppError> {
    let msg: string | null = null;
    try {
      const body = (await res.json()) as { message?: unknown; error?: unknown };
      const m =
        typeof body.message === "string" ? body.message : typeof body.error === "string" ? body.error : null;
      msg = m ? m.slice(0, 300) : null;
    } catch {
      /* corpo não-JSON: ignorado */
    }
    const suffix = msg ? ` Detalhe do sistema: ${msg}` : "";
    switch (res.status) {
      case 400:
      case 422:
        return new AppError("VALIDATION", `O sistema recusou os dados enviados.${suffix}`);
      case 401:
        return new AppError(
          "UPSTREAM",
          "O MCP não está autorizado na API do sistema (verifique SYSTEM_API_KEY).",
        );
      case 403:
        return new AppError("FORBIDDEN", `O sistema negou a operação para este usuário/empresa.${suffix}`);
      case 404:
        return new AppError("NOT_FOUND", `Registro não encontrado nesta empresa.${suffix}`);
      case 409:
        return new AppError("CONFLICT", `O sistema não permitiu a operação no estado atual.${suffix}`);
      case 429:
        return new AppError(
          "RATE_LIMITED",
          "A API do sistema está limitando requisições. Tente novamente em instantes.",
        );
      default:
        return new AppError("UPSTREAM", `A API do sistema retornou erro ${res.status}.`);
    }
  }
}
