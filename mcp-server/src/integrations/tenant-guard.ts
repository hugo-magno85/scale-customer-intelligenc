import type { CallContext } from "./adapter.js";
import { AppError } from "../utils/errors.js";
import { logger } from "../utils/logger.js";

/**
 * Defesa em profundidade: se a API devolver um registro com `tenantId` de outra empresa,
 * a resposta inteira é descartada e o incidente é registrado. O isolamento principal é feito
 * pelo sistema (cabeçalho de tenant); este filtro impede vazamento caso o sistema falhe.
 */
export function guardTenant<T>(c: CallContext, data: T): T {
  const bad = findForeign(data, c.identity.tenantId, 0);
  if (bad) {
    logger.error("TENANT_MISMATCH: resposta da API com dados de outra empresa foi bloqueada", {
      requestId: c.requestId,
      tenantId: c.identity.tenantId,
      foreignTenantId: bad,
      userId: c.identity.userId,
    });
    throw new AppError(
      "TENANT_MISMATCH",
      "A resposta do sistema continha dados de outra empresa e foi bloqueada por segurança. O incidente foi registrado.",
    );
  }
  return data;
}

function findForeign(v: unknown, tenant: string, depth: number): string | null {
  if (depth > 3 || v === null || typeof v !== "object") return null;
  if (Array.isArray(v)) {
    for (const x of v) {
      const r = findForeign(x, tenant, depth + 1);
      if (r) return r;
    }
    return null;
  }
  const o = v as Record<string, unknown>;
  if (typeof o.tenantId === "string" && o.tenantId !== tenant) return o.tenantId;
  for (const x of Object.values(o)) {
    const r = findForeign(x, tenant, depth + 1);
    if (r) return r;
  }
  return null;
}
