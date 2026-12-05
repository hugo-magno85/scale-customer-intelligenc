import { appendFile } from "node:fs/promises";
import type { Identity } from "../types/identity.js";
import { logger } from "./logger.js";
import { redact } from "./redact.js";

/** Registro de auditoria de cada execução de ferramenta (quem, empresa, o quê, resultado). */
export interface AuditEvent {
  ts: string;
  requestId: string;
  sessionId?: string;
  userId: string;
  tenantId: string;
  tokenId?: string;
  via: Identity["via"];
  tool: string;
  kind: "read" | "write";
  outcome: "success" | "error" | "denied" | "confirmation_required";
  errorCode?: string;
  durationMs: number;
  /** Parâmetros sem valores sensíveis. */
  args: unknown;
}

export interface AuditSink {
  write(e: AuditEvent): void;
}

/** Envia para o log (stderr) e, se configurado, para um arquivo JSONL. */
export function createAuditSink(file?: string): AuditSink & { events?: AuditEvent[] } {
  return {
    write(e) {
      const safe = { ...e, args: redact(e.args) };
      logger.info("audit", { audit: safe });
      if (file)
        void appendFile(file, JSON.stringify(safe) + "\n").catch((err: unknown) =>
          logger.error("falha ao gravar auditoria", { error: String(err) }),
        );
    },
  };
}

/** Sink em memória para testes. */
export function memoryAuditSink(): AuditSink & { events: AuditEvent[] } {
  const events: AuditEvent[] = [];
  return { events, write: (e) => void events.push({ ...e, args: redact(e.args) }) };
}
