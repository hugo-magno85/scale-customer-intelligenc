import { describe, expect, it } from "vitest";
import { Confirmations } from "../src/utils/confirm.js";
import { RateLimiter } from "../src/middleware/rate-limit.js";
import { redact } from "../src/utils/redact.js";

describe("códigos de confirmação", () => {
  it("valem uma vez, só para o mesmo pedido, usuário e empresa, e expiram", () => {
    let t = 1_000_000;
    const c = new Confirmations("segredo-de-teste", 60_000, () => t);
    const { code } = c.issue("u1", "a", "atualizar_cliente", { id: "1", status: "churned" });
    expect(c.consume(code, "u2", "a", "atualizar_cliente", { id: "1", status: "churned" })).toBe(false);
    expect(c.consume(code, "u1", "b", "atualizar_cliente", { id: "1", status: "churned" })).toBe(false);
    expect(c.consume(code, "u1", "a", "atualizar_cliente", { id: "2", status: "churned" })).toBe(false);
    expect(c.consume(code, "u1", "a", "atualizar_cliente", { status: "churned", id: "1" })).toBe(true);
    expect(c.consume(code, "u1", "a", "atualizar_cliente", { id: "1", status: "churned" })).toBe(false);
    const { code: c2 } = c.issue("u1", "a", "x", {});
    t += 61_000;
    expect(c.consume(c2, "u1", "a", "x", {})).toBe(false);
    expect(c.consume("lixo", "u1", "a", "x", {})).toBe(false);
  });
});

describe("limite de requisições", () => {
  it("bloqueia acima do limite por minuto e libera depois", () => {
    let t = 0;
    const r = new RateLimiter(2, () => t);
    expect(r.allow("k")).toBe(true);
    expect(r.allow("k")).toBe(true);
    expect(r.allow("k")).toBe(false);
    expect(r.allow("outro")).toBe(true);
    t += 60_001;
    expect(r.allow("k")).toBe(true);
  });
});

describe("mascaramento", () => {
  it("oculta campos sensíveis nos logs", () => {
    expect(
      redact({ nome: "x", senha: "1", apiKey: "2", nested: { authorization: "Bearer y", token: "z" } }),
    ).toEqual({
      nome: "x",
      senha: "[REDACTED]",
      apiKey: "[REDACTED]",
      nested: { authorization: "[REDACTED]", token: "[REDACTED]" },
    });
  });
});
