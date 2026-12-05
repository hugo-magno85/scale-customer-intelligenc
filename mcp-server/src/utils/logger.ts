/**
 * Logger estruturado (JSON por linha) SEMPRE em stderr: no modo STDIO o stdout é exclusivo
 * do protocolo MCP, e qualquer texto ali corromperia a comunicação com o Claude.
 */
type Level = "debug" | "info" | "warn" | "error";
const ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

let minLevel: Level = "info";
export function setLogLevel(l: Level) {
  minLevel = l;
}

export function log(level: Level, msg: string, fields: Record<string, unknown> = {}) {
  if (ORDER[level] < ORDER[minLevel]) return;
  process.stderr.write(JSON.stringify({ ts: new Date().toISOString(), level, msg, ...fields }) + "\n");
}

export const logger = {
  debug: (m: string, f?: Record<string, unknown>) => log("debug", m, f),
  info: (m: string, f?: Record<string, unknown>) => log("info", m, f),
  warn: (m: string, f?: Record<string, unknown>) => log("warn", m, f),
  error: (m: string, f?: Record<string, unknown>) => log("error", m, f),
};

/** Resume um erro para o log sem vazar segredos (mensagem + código, sem objetos de requisição). */
export function errorFields(e: unknown): Record<string, unknown> {
  if (e instanceof Error) {
    const code = (e as { code?: unknown }).code;
    return {
      error: e.message.slice(0, 500),
      errorName: e.name,
      ...(code ? { errorCode: String(code) } : {}),
    };
  }
  return { error: String(e).slice(0, 500) };
}
