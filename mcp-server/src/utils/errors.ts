/**
 * Erros com código estável. A mensagem é segura para o Claude/usuário: nunca inclui
 * credenciais, cabeçalhos ou stack trace. Detalhes internos ficam só nos logs.
 */
export type ErrorCode =
  | "NOT_CONFIGURED"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "VALIDATION"
  | "NOT_FOUND"
  | "CONFLICT"
  | "UPSTREAM"
  | "TIMEOUT"
  | "RATE_LIMITED"
  | "TENANT_MISMATCH"
  | "READ_ONLY"
  | "INTERNAL";

export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    /** Dados extras seguros para o cliente (ex.: campos inválidos). */
    readonly details?: Record<string, unknown>,
    /** Causa interna: só vai para o log. */
    readonly internal?: unknown,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const notConfigured = (what: string) =>
  new AppError(
    "NOT_CONFIGURED",
    `${what} não está disponível: a API do sistema não está configurada para esta operação. ` +
      "Nenhuma alteração foi feita. Configure SYSTEM_API_URL/SYSTEM_API_KEY ou o endpoint correspondente.",
  );

export function toAppError(e: unknown): AppError {
  if (e instanceof AppError) return e;
  return new AppError(
    "INTERNAL",
    "Erro interno ao executar a operação. Nenhum dado sensível foi exposto.",
    undefined,
    e,
  );
}
