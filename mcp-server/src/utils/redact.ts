const SECRET_KEYS = /pass(word)?|senha|token|secret|segredo|api[-_]?key|authorization|cookie|credential/i;

/** Remove valores sensíveis e limita o tamanho antes de registrar em log/auditoria. */
export function redact(value: unknown, depth = 0): unknown {
  if (depth > 4) return "[...]";
  if (value === null || typeof value !== "object") {
    if (typeof value === "string" && value.length > 300) return `${value.slice(0, 300)}…`;
    return value;
  }
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => redact(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = SECRET_KEYS.test(k) ? "[REDACTED]" : redact(v, depth + 1);
  }
  return out;
}
