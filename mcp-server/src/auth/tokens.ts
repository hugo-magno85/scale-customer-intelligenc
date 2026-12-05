import { randomUUID } from "node:crypto";
import { SignJWT, createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";
import type { Env } from "../config/env.js";
import { list } from "../config/env.js";
import type { Identity } from "../types/identity.js";
import { AppError } from "../utils/errors.js";
import { expandScopes } from "./permissions.js";

/**
 * Autenticação dos usuários do MCP.
 * - modo "token": JWT HS256 emitido por este servidor (`npm run token:create`), assinado com MCP_AUTH_SECRET.
 * - modo "oauth": JWT emitido por um servidor OAuth 2.0/OIDC externo, validado pela chave pública (JWKS).
 * Em ambos, a empresa (tenant) e as permissões vêm do token assinado — nunca do pedido do cliente.
 */
export interface TokenVerifier {
  verify(token: string, via: Identity["via"]): Promise<Identity>;
}

const secretKey = (secret: string) => new TextEncoder().encode(secret);
const strings = (v: unknown): string[] =>
  Array.isArray(v)
    ? v.filter((x): x is string => typeof x === "string")
    : typeof v === "string"
      ? v.split(/\s+/).filter(Boolean)
      : [];

function toIdentity(p: JWTPayload, tenantClaim: string, via: Identity["via"]): Identity {
  const tenantId = p[tenantClaim];
  if (!p.sub) throw new AppError("UNAUTHORIZED", "Token sem usuário (sub).");
  if (typeof tenantId !== "string" || !tenantId)
    throw new AppError(
      "UNAUTHORIZED",
      "Token sem empresa vinculada: o acesso exige um tenant definido no token.",
    );
  return {
    userId: p.sub,
    tenantId,
    name: typeof p.name === "string" ? p.name : undefined,
    scopes: expandScopes(strings(p.roles), [...strings(p.scope), ...strings(p.scp)]),
    tokenId: typeof p.jti === "string" ? p.jti : undefined,
    via,
  };
}

export function createVerifier(env: Env): TokenVerifier {
  const revoked = new Set(list(env.MCP_REVOKED_TOKEN_IDS));
  const check = (id: Identity) => {
    if (id.tokenId && revoked.has(id.tokenId)) throw new AppError("UNAUTHORIZED", "Token revogado.");
    return id;
  };
  if (env.MCP_AUTH_MODE === "oauth") {
    const jwks = createRemoteJWKSet(new URL(env.MCP_OAUTH_JWKS_URL!));
    return {
      async verify(token, via) {
        try {
          const { payload } = await jwtVerify(token, jwks, {
            issuer: env.MCP_OAUTH_ISSUER,
            audience: env.MCP_AUTH_AUDIENCE,
            algorithms: ["RS256", "ES256", "PS256"],
          });
          return check(toIdentity(payload, env.MCP_OAUTH_TENANT_CLAIM, via));
        } catch (e) {
          if (e instanceof AppError) throw e;
          throw new AppError("UNAUTHORIZED", "Token inválido ou expirado.", undefined, e);
        }
      },
    };
  }
  const key = secretKey(env.MCP_AUTH_SECRET!);
  return {
    async verify(token, via) {
      try {
        const { payload } = await jwtVerify(token, key, {
          issuer: env.MCP_AUTH_ISSUER,
          audience: env.MCP_AUTH_AUDIENCE,
          algorithms: ["HS256"],
        });
        return check(toIdentity(payload, "tenant_id", via));
      } catch (e) {
        if (e instanceof AppError) throw e;
        throw new AppError("UNAUTHORIZED", "Token inválido ou expirado.", undefined, e);
      }
    },
  };
}

export interface IssueTokenInput {
  userId: string;
  tenantId: string;
  name?: string;
  roles?: string[];
  scopes?: string[];
  /** Validade, ex.: "30d", "12h". */
  expiresIn?: string;
}

/** Emite um token HS256 (modo token). Retorna o token e o jti para eventual revogação. */
export async function issueToken(
  env: Pick<Env, "MCP_AUTH_SECRET" | "MCP_AUTH_ISSUER" | "MCP_AUTH_AUDIENCE">,
  i: IssueTokenInput,
) {
  if (!env.MCP_AUTH_SECRET || env.MCP_AUTH_SECRET.length < 32)
    throw new Error("MCP_AUTH_SECRET ausente ou curto (mínimo 32 caracteres)");
  const jti = randomUUID();
  const token = await new SignJWT({
    tenant_id: i.tenantId,
    roles: i.roles ?? [],
    scope: (i.scopes ?? []).join(" "),
    ...(i.name ? { name: i.name } : {}),
  })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(i.userId)
    .setIssuer(env.MCP_AUTH_ISSUER)
    .setAudience(env.MCP_AUTH_AUDIENCE)
    .setJti(jti)
    .setIssuedAt()
    .setExpirationTime(i.expiresIn ?? "30d")
    .sign(secretKey(env.MCP_AUTH_SECRET));
  return { token, jti };
}
