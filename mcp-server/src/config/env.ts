import { z } from "zod";

const bool = (def: boolean) =>
  z
    .enum(["true", "false", "1", "0", ""])
    .optional()
    .transform((v) => (v === undefined || v === "" ? def : v === "true" || v === "1"));
const optionalUrl = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v : undefined))
  .pipe(z.url().optional());

/**
 * Toda a configuração vem de variáveis de ambiente (nada fixo no código).
 * Valores inválidos impedem a inicialização com uma mensagem clara.
 */
export const EnvSchema = z
  .object({
    NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
    LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),

    // Transporte
    MCP_TRANSPORT: z.enum(["stdio", "http"]).default("stdio"),
    MCP_PORT: z.coerce.number().int().min(1).max(65535).default(3333),
    MCP_HOST: z.string().default("127.0.0.1"),
    /** URL pública do MCP (ex.: https://mcp.suaempresa.com.br/mcp). Usada na descoberta OAuth. */
    MCP_PUBLIC_URL: optionalUrl,
    /** Hosts aceitos no cabeçalho Host (proteção contra DNS rebinding). Separados por vírgula. */
    MCP_ALLOWED_HOSTS: z.string().default(""),
    /** Origens aceitas (navegadores). Vazio = requisições sem Origin apenas. */
    MCP_ALLOWED_ORIGINS: z.string().default(""),
    MCP_TRUST_PROXY: bool(false),
    MCP_TLS_CERT_FILE: z.string().optional(),
    MCP_TLS_KEY_FILE: z.string().optional(),
    MCP_SESSION_TTL_MINUTES: z.coerce.number().int().min(1).max(1440).default(60),
    MCP_MAX_SESSIONS: z.coerce.number().int().min(1).max(10000).default(500),
    MCP_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).max(10000).default(120),

    // Autenticação dos usuários do MCP
    MCP_AUTH_MODE: z.enum(["token", "oauth"]).default("token"),
    /** Segredo HS256 dos tokens emitidos por este servidor (>= 32 caracteres). */
    MCP_AUTH_SECRET: z.string().optional(),
    MCP_AUTH_ISSUER: z.string().default("scale-mcp-server"),
    MCP_AUTH_AUDIENCE: z.string().default("scale-mcp"),
    /** Modo oauth: JWKS do servidor de autorização e nome do claim com a empresa. */
    MCP_OAUTH_JWKS_URL: optionalUrl,
    MCP_OAUTH_ISSUER: z.string().optional(),
    MCP_OAUTH_AUTHORIZATION_SERVER: optionalUrl,
    MCP_OAUTH_TENANT_CLAIM: z.string().default("tenant_id"),
    /** Token usado no modo STDIO (Claude Desktop local). Gerado com `npm run token:create`. */
    MCP_LOCAL_TOKEN: z.string().optional(),
    /** IDs de tokens revogados (jti), separados por vírgula. */
    MCP_REVOKED_TOKEN_IDS: z.string().default(""),

    // Login com a conta do sistema (OAuth 2.1 embutido para Claude no navegador e Desktop)
    /** "scale-ci": o próprio MCP é o servidor de autorização; o usuário entra com e-mail e senha do SCI. */
    MCP_LOGIN_PROVIDER: z.enum(["none", "scale-ci"]).default("none"),
    /** Pasta de dados persistentes (clientes OAuth, refresh tokens, chaves por empresa cifradas). */
    MCP_DATA_DIR: z.string().default("./data"),
    MCP_ACCESS_TOKEN_TTL_MINUTES: z.coerce.number().int().min(5).max(1440).default(60),
    MCP_REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(30),
    /** Redirecionamentos OAuth aceitos além dos do Claude (claude.ai/claude.com) e loopback. Vírgula separa. */
    MCP_OAUTH_EXTRA_REDIRECT_URIS: z.string().default(""),

    // Operações
    MCP_READ_ONLY: bool(false),
    /** Exige confirmação explícita também para toda escrita (não só as críticas). */
    MCP_CONFIRM_ALL_WRITES: bool(false),
    MCP_AUDIT_LOG_FILE: z.string().optional(),

    // Sistema integrado
    SYSTEM_API_PROFILE: z.enum(["generic", "scale-ci"]).default("generic"),
    SYSTEM_API_URL: optionalUrl,
    SYSTEM_API_KEY: z.string().optional(),
    /** Cabeçalho onde a empresa é enviada à API do sistema. */
    SYSTEM_API_TENANT_HEADER: z.string().default("x-tenant-id"),
    SYSTEM_API_TIMEOUT_MS: z.coerce.number().int().min(500).max(120000).default(15000),
    SYSTEM_API_RETRIES: z.coerce.number().int().min(0).max(5).default(2),
    /** Arquivo JSON opcional que sobrescreve método/caminho dos endpoints do perfil genérico. */
    SYSTEM_API_ENDPOINTS_FILE: z.string().optional(),
  })
  .superRefine((e, ctx) => {
    if (e.MCP_AUTH_MODE === "token" && (!e.MCP_AUTH_SECRET || e.MCP_AUTH_SECRET.length < 32))
      ctx.addIssue({
        code: "custom",
        path: ["MCP_AUTH_SECRET"],
        message:
          "obrigatório no modo token, com pelo menos 32 caracteres (gere com: openssl rand -base64 48)",
      });
    if (e.MCP_AUTH_MODE === "oauth" && !e.MCP_OAUTH_JWKS_URL)
      ctx.addIssue({ code: "custom", path: ["MCP_OAUTH_JWKS_URL"], message: "obrigatório no modo oauth" });
    if (e.MCP_TRANSPORT === "stdio" && !e.MCP_LOCAL_TOKEN && e.NODE_ENV !== "test")
      ctx.addIssue({
        code: "custom",
        path: ["MCP_LOCAL_TOKEN"],
        message: "obrigatório no modo stdio (gere com: npm run token:create)",
      });
    if (e.MCP_LOGIN_PROVIDER === "scale-ci") {
      if (e.MCP_AUTH_MODE !== "token")
        ctx.addIssue({
          code: "custom",
          path: ["MCP_AUTH_MODE"],
          message: "use token com MCP_LOGIN_PROVIDER=scale-ci",
        });
      if (e.MCP_TRANSPORT !== "http")
        ctx.addIssue({
          code: "custom",
          path: ["MCP_TRANSPORT"],
          message: "o login exige MCP_TRANSPORT=http",
        });
      if (!e.MCP_PUBLIC_URL)
        ctx.addIssue({
          code: "custom",
          path: ["MCP_PUBLIC_URL"],
          message: "obrigatório com MCP_LOGIN_PROVIDER (URL do /mcp)",
        });
      if (e.SYSTEM_API_PROFILE !== "scale-ci" || !e.SYSTEM_API_URL)
        ctx.addIssue({
          code: "custom",
          path: ["SYSTEM_API_PROFILE"],
          message: "MCP_LOGIN_PROVIDER=scale-ci exige SYSTEM_API_PROFILE=scale-ci e SYSTEM_API_URL",
        });
    }
    // Em produção, https; exceção: serviço na rede interna do Docker (nome sem ponto, ex.: http://api:4000).
    const internal = (() => {
      try {
        const h = new URL(e.SYSTEM_API_URL ?? "").hostname;
        return !h.includes(".") || h === "localhost";
      } catch {
        return false;
      }
    })();
    if (
      e.SYSTEM_API_URL &&
      e.NODE_ENV === "production" &&
      !e.SYSTEM_API_URL.startsWith("https://") &&
      !internal
    )
      ctx.addIssue({ code: "custom", path: ["SYSTEM_API_URL"], message: "use https:// em produção" });
    if (e.MCP_TRANSPORT === "http" && e.NODE_ENV === "production") {
      const tls = e.MCP_TLS_CERT_FILE && e.MCP_TLS_KEY_FILE;
      if (!tls && !e.MCP_TRUST_PROXY)
        ctx.addIssue({
          code: "custom",
          path: ["MCP_TRUST_PROXY"],
          message:
            "HTTPS é obrigatório em produção: informe MCP_TLS_CERT_FILE/MCP_TLS_KEY_FILE ou rode atrás de proxy HTTPS com MCP_TRUST_PROXY=true",
        });
      if (!e.MCP_PUBLIC_URL?.startsWith("https://"))
        ctx.addIssue({
          code: "custom",
          path: ["MCP_PUBLIC_URL"],
          message: "obrigatório em produção, com https://",
        });
    }
  });

export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const r = EnvSchema.safeParse(source);
  if (!r.success) {
    const lines = r.error.issues.map((i) => `  - ${i.path.join(".") || "(geral)"}: ${i.message}`);
    throw new Error(`Configuração inválida:\n${lines.join("\n")}`);
  }
  return r.data;
}

export const list = (v: string) =>
  v
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
