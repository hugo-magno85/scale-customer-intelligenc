import { randomUUID } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { Scope } from "../auth/permissions.js";
import type { CallContext, SystemAdapter } from "../integrations/adapter.js";
import type { Identity } from "../types/identity.js";
import type { AuditSink } from "../utils/audit.js";
import type { Confirmations } from "../utils/confirm.js";
import { AppError, toAppError } from "../utils/errors.js";
import { errorFields, logger } from "../utils/logger.js";

/** Dependências compartilhadas por todas as ferramentas. */
export interface ToolDeps {
  adapter: SystemAdapter;
  audit: AuditSink;
  confirmations: Confirmations;
  readOnly: boolean;
  confirmAllWrites: boolean;
}

export interface ToolResultData {
  /** Frase curta para o Claude (o que foi encontrado/feito). */
  summary: string;
  /** Dados estruturados (vão em structuredContent e como JSON no texto). */
  data: Record<string, unknown>;
}

/**
 * Definição de ferramenta. Para cadastrar uma nova: crie com `defineTool` e inclua no array de
 * src/tools/index.ts. Escopo, validação, confirmação, auditoria e erros são aplicados pelo registro.
 */
export interface ToolDefinition<S extends z.ZodRawShape = z.ZodRawShape> {
  name: string;
  title: string;
  /** Texto que o Claude lê para decidir quando usar a ferramenta. Seja específico. */
  description: string;
  scope: Scope;
  kind: "read" | "write";
  input: S;
  /** Retorna o motivo quando a chamada é crítica e exige confirmação explícita. */
  critical?: (args: z.infer<z.ZodObject<S>>) => string | null;
  /** Resumo legível do que será feito (mostrado ao pedir confirmação). */
  describe?: (args: z.infer<z.ZodObject<S>>) => string;
  run: (args: z.infer<z.ZodObject<S>>, ctx: CallContext, deps: ToolDeps) => Promise<ToolResultData>;
}

export const defineTool = <S extends z.ZodRawShape>(d: ToolDefinition<S>) => d as unknown as ToolDefinition;

const CONFIRM_FIELD = z
  .string()
  .max(80)
  .optional()
  .describe(
    "Código de confirmação devolvido pela própria ferramenta quando a operação é crítica. " +
      "Só envie depois que o usuário concordar explicitamente com o resumo mostrado.",
  );

function ok(r: ToolResultData): CallToolResult {
  return {
    content: [{ type: "text", text: `${r.summary}\n\n${JSON.stringify(r.data, null, 2)}` }],
    structuredContent: { ok: true, ...r.data },
  };
}
function fail(e: AppError): CallToolResult {
  const erro = { codigo: e.code, mensagem: e.message, ...(e.details ? { detalhes: e.details } : {}) };
  return {
    isError: true,
    content: [{ type: "text", text: `Erro (${e.code}): ${e.message}` }],
    structuredContent: { ok: false, erro },
  };
}

/** Executa uma ferramenta com autorização, modo somente leitura, confirmação e auditoria. */
export async function executeTool(
  def: ToolDefinition,
  rawArgs: Record<string, unknown>,
  identity: Identity,
  deps: ToolDeps,
  meta: { sessionId?: string; signal?: AbortSignal } = {},
): Promise<CallToolResult> {
  const requestId = randomUUID();
  const started = Date.now();
  const { confirmacao, ...args } = rawArgs as { confirmacao?: string } & Record<string, unknown>;
  const audit = (outcome: "success" | "error" | "denied" | "confirmation_required", errorCode?: string) =>
    deps.audit.write({
      ts: new Date().toISOString(),
      requestId,
      sessionId: meta.sessionId,
      userId: identity.userId,
      tenantId: identity.tenantId,
      tokenId: identity.tokenId,
      via: identity.via,
      tool: def.name,
      kind: def.kind,
      outcome,
      errorCode,
      durationMs: Date.now() - started,
      args,
    });

  if (!identity.scopes.has(def.scope)) {
    audit("denied", "FORBIDDEN");
    return fail(
      new AppError("FORBIDDEN", `Seu acesso não inclui a permissão "${def.scope}" exigida por ${def.name}.`),
    );
  }
  if (def.kind === "write" && deps.readOnly) {
    audit("denied", "READ_ONLY");
    return fail(
      new AppError("READ_ONLY", "Este servidor MCP está em modo somente leitura (MCP_READ_ONLY=true)."),
    );
  }
  if (def.kind === "write") {
    const reason =
      def.critical?.(args as never) ??
      (deps.confirmAllWrites ? "toda escrita exige confirmação neste servidor" : null);
    if (reason) {
      if (!confirmacao) {
        const { code, expiresAt } = deps.confirmations.issue(
          identity.userId,
          identity.tenantId,
          def.name,
          args,
        );
        audit("confirmation_required");
        const resumo = def.describe?.(args as never) ?? `${def.title} com os parâmetros informados`;
        return {
          content: [
            {
              type: "text",
              text:
                `CONFIRMAÇÃO NECESSÁRIA — nada foi executado.\nMotivo: ${reason}.\nO que será feito: ${resumo}.\n` +
                `Mostre este resumo ao usuário. Somente se ele concordar, chame ${def.name} novamente com os MESMOS parâmetros ` +
                `e confirmacao="${code}" (válido até ${expiresAt}).`,
            },
          ],
          structuredContent: {
            ok: false,
            status: "confirmacao_necessaria",
            motivo: reason,
            resumo,
            confirmacao: code,
            expiraEm: expiresAt,
          },
        };
      }
      if (!deps.confirmations.consume(confirmacao, identity.userId, identity.tenantId, def.name, args)) {
        audit("denied", "INVALID_CONFIRMATION");
        return fail(
          new AppError(
            "VALIDATION",
            "Código de confirmação inválido, expirado, já usado ou de outro pedido. Chame a ferramenta sem confirmacao para gerar um novo.",
          ),
        );
      }
    }
  }

  try {
    const r = await def.run(args as never, { identity, requestId, signal: meta.signal }, deps);
    audit("success");
    return ok(r);
  } catch (e) {
    const err = toAppError(e);
    if (err.code === "INTERNAL" || err.code === "TENANT_MISMATCH")
      logger.error("falha na ferramenta", { tool: def.name, requestId, ...errorFields(err.internal ?? e) });
    else logger.warn("ferramenta retornou erro", { tool: def.name, requestId, code: err.code });
    audit("error", err.code);
    return fail(err);
  }
}

/**
 * Registra no servidor MCP somente as ferramentas que o usuário pode usar (a autorização
 * também é conferida na execução). Ferramentas de escrita recebem o campo `confirmacao`.
 */
export function registerTools(
  server: McpServer,
  tools: ToolDefinition[],
  identity: Identity,
  deps: ToolDeps,
  sessionId: () => string | undefined,
) {
  for (const def of tools) {
    if (!identity.scopes.has(def.scope)) continue;
    if (def.kind === "write" && deps.readOnly) continue;
    const shape = def.kind === "write" ? { ...def.input, confirmacao: CONFIRM_FIELD } : def.input;
    server.registerTool(
      def.name,
      {
        title: def.title,
        description: def.description,
        inputSchema: shape,
        annotations: {
          title: def.title,
          readOnlyHint: def.kind === "read",
          destructiveHint: def.kind === "write" ? !!def.critical : false,
          idempotentHint: def.kind === "read",
          openWorldHint: false,
        },
      },
      async (args: Record<string, unknown>, extra: { signal?: AbortSignal }) =>
        executeTool(def, args, identity, deps, { sessionId: sessionId(), signal: extra.signal }),
    );
  }
}
