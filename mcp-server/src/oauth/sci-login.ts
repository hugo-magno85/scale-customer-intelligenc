import { AppError } from "../utils/errors.js";

/**
 * Cliente das rotas de conta do Scale Customer Intelligence usadas no login do conector:
 * login (e-mail/senha), /auth/me, criação da chave de serviço da empresa e logout.
 * A senha só trafega nesta chamada de login e nunca é guardada.
 */
export interface SciMembership {
  tenantId: string;
  tenantName: string;
  roleName: string;
  permissions: string[];
}
export interface SciMe {
  id: string;
  email: string;
  name: string;
  memberships: SciMembership[];
}

/** Permissões pedidas para a chave do conector (o SCI limita às que o admin tem). */
export const CONNECTOR_KEY_PERMISSIONS = [
  "customers.read",
  "customers.manage",
  "meetings.read",
  "analyses.read",
  "action_plans.read",
  "action_plans.manage",
  "reports.read",
];
export const CONNECTOR_KEY_NAME = "Claude (conector MCP)";

export class SciAccountClient {
  private readonly base: string;
  constructor(
    baseUrl: string,
    private readonly timeoutMs: number,
    private readonly f: typeof fetch = fetch,
  ) {
    this.base = baseUrl.replace(/\/+$/, "");
  }

  private async call(path: string, init: RequestInit & { headers?: Record<string, string> } = {}) {
    try {
      return await this.f(`${this.base}${path}`, {
        ...init,
        headers: {
          accept: "application/json",
          ...(init.body ? { "content-type": "application/json" } : {}),
          ...init.headers,
        },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      throw new AppError(
        "UPSTREAM",
        "Não foi possível falar com o Scale agora. Tente de novo em instantes.",
        undefined,
        e,
      );
    }
  }

  /** Retorna o token da sessão criada pelo login. */
  async login(email: string, password: string): Promise<string> {
    const r = await this.call("/auth/login", { method: "POST", body: JSON.stringify({ email, password }) });
    if (r.status === 401 || r.status === 400)
      throw new AppError("UNAUTHORIZED", "E-mail ou senha inválidos.");
    if (r.status === 429)
      throw new AppError("RATE_LIMITED", "Muitas tentativas. Aguarde um minuto e tente de novo.");
    if (!r.ok) throw new AppError("UPSTREAM", "O Scale não conseguiu concluir o login agora.");
    const cookies = r.headers.getSetCookie?.() ?? [];
    const m = cookies.map((c) => /^sci_session=([^;]+)/.exec(c)).find(Boolean);
    if (!m?.[1]) throw new AppError("UPSTREAM", "O Scale não devolveu a sessão do login.");
    return decodeURIComponent(m[1]);
  }

  async me(bearer: string, extra: Record<string, string> = {}): Promise<SciMe> {
    const r = await this.call("/auth/me", { headers: { authorization: `Bearer ${bearer}`, ...extra } });
    if (r.status === 401) throw new AppError("UNAUTHORIZED", "Credencial do Scale inválida ou revogada.");
    if (r.status === 403)
      throw new AppError("FORBIDDEN", "Usuário sem acesso ativo a esta empresa no Scale.");
    if (!r.ok) throw new AppError("UPSTREAM", "Falha ao consultar o usuário no Scale.");
    return (await r.json()) as SciMe;
  }

  /** Usuário e permissões efetivas pela chave da empresa (chave ∩ papel). */
  async meViaKey(key: string, tenantId: string, actingUserId: string) {
    const me = await this.me(key, { "x-tenant-id": tenantId, "x-acting-user-id": actingUserId });
    const m = me.memberships.find((x) => x.tenantId === tenantId);
    if (!m) throw new AppError("FORBIDDEN", "Usuário sem acesso ativo a esta empresa no Scale.");
    return { me, membership: m };
  }

  async createConnectorKey(session: string, tenantId: string, adminPermissions: string[]) {
    const permissions = CONNECTOR_KEY_PERMISSIONS.filter((p) => adminPermissions.includes(p));
    if (!permissions.length) throw new AppError("FORBIDDEN", "Seu papel não tem permissões para o conector.");
    const r = await this.call("/service-keys", {
      method: "POST",
      headers: { authorization: `Bearer ${session}`, "x-tenant-id": tenantId },
      body: JSON.stringify({ name: CONNECTOR_KEY_NAME, permissions, expiresInDays: 365 }),
    });
    if (r.status === 403)
      throw new AppError("FORBIDDEN", "Só quem administra integrações da empresa pode ativar o conector.");
    if (!r.ok) throw new AppError("UPSTREAM", "O Scale não conseguiu criar a chave do conector.");
    const k = (await r.json()) as { id: string; key: string };
    return { keyId: k.id, key: k.key };
  }

  async logout(session: string) {
    await this.call("/auth/logout", {
      method: "POST",
      headers: { authorization: `Bearer ${session}` },
    }).catch(() => undefined);
  }
}

/** Permissões do Scale → escopos das ferramentas do MCP. */
export function scopesFromPermissions(perms: string[]): string[] {
  const has = (p: string) => perms.includes(p);
  const s: string[] = [];
  if (has("customers.read")) s.push("clientes:ler", "contatos:ler", "negocios:ler", "historico:ler");
  if (has("customers.manage")) s.push("clientes:escrever", "negocios:escrever");
  if (has("action_plans.read")) s.push("tarefas:ler");
  if (has("action_plans.manage")) s.push("tarefas:escrever");
  if (has("reports.read")) s.push("indicadores:ler");
  if (has("analyses.read")) s.push("inteligencia:ler");
  return s;
}
