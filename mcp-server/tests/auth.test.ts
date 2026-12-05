import { SignJWT } from "jose";
import { describe, expect, it } from "vitest";
import { createVerifier } from "../src/auth/tokens.js";
import { expandScopes } from "../src/auth/permissions.js";
import { loadEnv } from "../src/config/env.js";
import { TEST_SECRET, testEnv, tokenFor } from "./helpers.js";

describe("autenticação", () => {
  const env = testEnv();
  const verifier = createVerifier(env);

  it("aceita token válido e extrai usuário, empresa e escopos", async () => {
    const { token, jti } = await tokenFor(env, { roles: ["leitor"], scopes: ["tarefas:escrever"] });
    const id = await verifier.verify(token, "http");
    expect(id.userId).toBe("u1");
    expect(id.tenantId).toBe("empresa-a");
    expect(id.tokenId).toBe(jti);
    expect(id.scopes.has("clientes:ler")).toBe(true);
    expect(id.scopes.has("tarefas:escrever")).toBe(true);
    expect(id.scopes.has("clientes:escrever")).toBe(false);
  });

  it("recusa token inválido, adulterado, de outro segredo e expirado", async () => {
    await expect(verifier.verify("abc", "http")).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    const { token } = await tokenFor(env);
    const tampered = token.slice(0, -3) + (token.endsWith("A") ? "BBB" : "AAA");
    await expect(verifier.verify(tampered, "http")).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    const other = testEnv({ MCP_AUTH_SECRET: "outro-segredo-de-teste-000000000000000000000" });
    const { token: t2 } = await tokenFor(other);
    await expect(verifier.verify(t2, "http")).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    const { token: t3 } = await tokenFor(env, { expiresIn: "-1m" });
    await expect(verifier.verify(t3, "http")).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("recusa token revogado (jti em MCP_REVOKED_TOKEN_IDS)", async () => {
    const { token, jti } = await tokenFor(env);
    const v = createVerifier(testEnv({ MCP_REVOKED_TOKEN_IDS: `outro,${jti}` }));
    await expect(v.verify(token, "http")).rejects.toThrow(/revogado/);
  });

  it("recusa token sem empresa (tenant)", async () => {
    const token = await new SignJWT({ roles: ["gestor"] })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject("u1")
      .setIssuer(env.MCP_AUTH_ISSUER)
      .setAudience(env.MCP_AUTH_AUDIENCE)
      .setExpirationTime("1h")
      .sign(new TextEncoder().encode(TEST_SECRET));
    await expect(verifier.verify(token, "http")).rejects.toThrow(/empresa/);
  });

  it("recusa algoritmo 'none' e audiência diferente", async () => {
    const header = Buffer.from(JSON.stringify({ alg: "none" })).toString("base64url");
    const payload = Buffer.from(
      JSON.stringify({ sub: "u1", tenant_id: "empresa-a", aud: "scale-mcp", iss: "scale-mcp-server" }),
    ).toString("base64url");
    await expect(verifier.verify(`${header}.${payload}.`, "http")).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    const { token } = await tokenFor(testEnv({ MCP_AUTH_AUDIENCE: "outra" }));
    await expect(verifier.verify(token, "http")).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("papéis e escopos desconhecidos são ignorados", () => {
    expect([...expandScopes(["superuser"], ["tudo:liberado"])]).toEqual([]);
  });
});

describe("configuração", () => {
  it("exige segredo forte no modo token", () => {
    expect(() => loadEnv({ NODE_ENV: "test", MCP_AUTH_SECRET: "curto" })).toThrow(/MCP_AUTH_SECRET/);
  });
  it("exige MCP_LOCAL_TOKEN no modo stdio fora de teste", () => {
    expect(() => loadEnv({ NODE_ENV: "development", MCP_AUTH_SECRET: TEST_SECRET })).toThrow(
      /MCP_LOCAL_TOKEN/,
    );
  });
  it("exige HTTPS e URL pública em produção no modo http", () => {
    expect(() =>
      loadEnv({ NODE_ENV: "production", MCP_TRANSPORT: "http", MCP_AUTH_SECRET: TEST_SECRET }),
    ).toThrow(/HTTPS|MCP_PUBLIC_URL/);
    expect(() =>
      loadEnv({
        NODE_ENV: "production",
        MCP_TRANSPORT: "http",
        MCP_AUTH_SECRET: TEST_SECRET,
        MCP_TRUST_PROXY: "true",
        MCP_PUBLIC_URL: "https://mcp.exemplo.com/mcp",
        SYSTEM_API_URL: "http://api.exemplo.com",
      }),
    ).toThrow(/https/);
  });
  it("modo oauth exige JWKS", () => {
    expect(() => loadEnv({ NODE_ENV: "test", MCP_AUTH_MODE: "oauth" })).toThrow(/JWKS/);
  });
});
