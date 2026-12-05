import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Confirmação explícita de operações críticas, em duas etapas:
 * 1) a ferramenta é chamada sem `confirmacao` → nada é executado; volta um código e o resumo do que será feito;
 * 2) o Claude mostra o resumo ao usuário e, com a concordância dele, chama de novo com o mesmo pedido + código.
 * O código é um HMAC de (usuário, empresa, ferramenta, parâmetros, validade): não serve para outro pedido,
 * outro usuário ou outra empresa, expira em poucos minutos e só pode ser usado uma vez.
 */
export class Confirmations {
  private used = new Map<string, number>();
  constructor(
    private readonly secret: string,
    private readonly ttlMs = 5 * 60_000,
    private readonly now = () => Date.now(),
  ) {}

  private sign(payload: string) {
    return createHmac("sha256", this.secret).update(payload).digest("base64url").slice(0, 32);
  }
  private payload(userId: string, tenantId: string, tool: string, args: unknown, exp: number) {
    return JSON.stringify([userId, tenantId, tool, canonical(args), exp]);
  }

  issue(userId: string, tenantId: string, tool: string, args: unknown) {
    const exp = this.now() + this.ttlMs;
    const code = `${this.sign(this.payload(userId, tenantId, tool, args, exp))}.${exp.toString(36)}`;
    return { code, expiresAt: new Date(exp).toISOString() };
  }

  /** Valida e consome o código. Retorna false se inválido, expirado, de outro pedido ou já usado. */
  consume(code: string, userId: string, tenantId: string, tool: string, args: unknown): boolean {
    const [sig, expRaw] = code.split(".");
    if (!sig || !expRaw) return false;
    const exp = parseInt(expRaw, 36);
    if (!Number.isFinite(exp) || exp < this.now()) return false;
    const expected = this.sign(this.payload(userId, tenantId, tool, args, exp));
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return false;
    this.gc();
    if (this.used.has(code)) return false;
    this.used.set(code, exp);
    return true;
  }

  private gc() {
    const t = this.now();
    for (const [k, exp] of this.used) if (exp < t) this.used.delete(k);
  }
}

/** JSON com chaves ordenadas (o mesmo pedido gera sempre o mesmo texto). */
export function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === "object")
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>)
        .filter(([, x]) => x !== undefined)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, x]) => [k, canonical(x)]),
    );
  return v;
}
