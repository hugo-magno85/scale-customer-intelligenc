#!/usr/bin/env node
/**
 * Emite um token de acesso ao MCP (modo token).
 * Uso: npm run token:create -- --user <id> --tenant <id> [--name "Nome"] [--roles leitor,operador] [--scopes a,b] [--expires 30d]
 * O token é impresso uma única vez; guarde-o como segredo. Para revogar, adicione o jti em MCP_REVOKED_TOKEN_IDS.
 */
import { parseArgs } from "node:util";
import { ROLES, SCOPES } from "./permissions.js";
import { issueToken } from "./tokens.js";

const { values } = parseArgs({
  options: {
    user: { type: "string" },
    tenant: { type: "string" },
    name: { type: "string" },
    roles: { type: "string", default: "" },
    scopes: { type: "string", default: "" },
    expires: { type: "string", default: "30d" },
    help: { type: "boolean", short: "h", default: false },
  },
});

const split = (v?: string) =>
  (v ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
const roles = split(values.roles);
const scopes = split(values.scopes);

if (values.help || !values.user || !values.tenant || (!roles.length && !scopes.length)) {
  process.stderr.write(
    "Uso: npm run token:create -- --user <id> --tenant <id> --roles leitor|operador|gestor [--scopes ...] [--expires 30d]\n" +
      `Papéis: ${Object.keys(ROLES).join(", ")}\nEscopos: ${Object.keys(SCOPES).join(", ")}\n`,
  );
  process.exit(values.help ? 0 : 1);
}
const badRole = roles.find((r) => !(r in ROLES));
const badScope = scopes.find((s) => !(s in SCOPES));
if (badRole || badScope) {
  process.stderr.write(`Papel/escopo desconhecido: ${badRole ?? badScope}\n`);
  process.exit(1);
}

const { token, jti } = await issueToken(
  {
    MCP_AUTH_SECRET: process.env.MCP_AUTH_SECRET,
    MCP_AUTH_ISSUER: process.env.MCP_AUTH_ISSUER ?? "scale-mcp-server",
    MCP_AUTH_AUDIENCE: process.env.MCP_AUTH_AUDIENCE ?? "scale-mcp",
  },
  {
    userId: values.user,
    tenantId: values.tenant,
    name: values.name,
    roles,
    scopes,
    expiresIn: values.expires,
  },
);
process.stderr.write(`Token emitido (jti=${jti}, validade ${values.expires}). Guarde como segredo:\n`);
process.stdout.write(token + "\n");
