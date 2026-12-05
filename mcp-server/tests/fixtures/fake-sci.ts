/**
 * SCI FALSO usado SOMENTE nos testes do login do conector: contas, empresas, chaves de serviço
 * e /customers no formato da API real. Nunca é usado em execução real.
 */
import { randomBytes } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";

interface User {
  id: string;
  email: string;
  name: string;
  password: string;
  memberships: { tenantId: string; tenantName: string; roleName: string; permissions: string[] }[];
}
interface Key {
  id: string;
  tenantId: string;
  permissions: string[];
  revoked: boolean;
}

const ADMIN = [
  "customers.read",
  "customers.manage",
  "meetings.read",
  "analyses.read",
  "action_plans.read",
  "action_plans.manage",
  "reports.read",
  "integrations.read",
  "integrations.manage",
  "users.manage",
];
const ANALYST = ["customers.read", "meetings.read", "analyses.read", "action_plans.read", "reports.read"];

export async function startFakeSci() {
  const TA = "11111111-1111-4111-8111-111111111111";
  const TB = "22222222-2222-4222-8222-222222222222";
  const users: User[] = [
    {
      id: "aaaaaaaa-0000-4000-8000-000000000001",
      email: "ana@a.com",
      name: "Ana Admin",
      password: "senha-da-ana",
      memberships: [{ tenantId: TA, tenantName: "Empresa A", roleName: "Administrador", permissions: ADMIN }],
    },
    {
      id: "aaaaaaaa-0000-4000-8000-000000000002",
      email: "ivo@a.com",
      name: "Ivo Analista",
      password: "senha-do-ivo",
      memberships: [{ tenantId: TA, tenantName: "Empresa A", roleName: "Analista", permissions: ANALYST }],
    },
    {
      id: "bbbbbbbb-0000-4000-8000-000000000003",
      email: "bia@b.com",
      name: "Bia",
      password: "senha-da-bia",
      memberships: [{ tenantId: TB, tenantName: "Empresa B", roleName: "CS", permissions: ANALYST }],
    },
    {
      id: "cccccccc-0000-4000-8000-000000000004",
      email: "duo@x.com",
      name: "Duo",
      password: "senha-do-duo",
      memberships: [
        { tenantId: TA, tenantName: "Empresa A", roleName: "Administrador", permissions: ADMIN },
        { tenantId: TB, tenantName: "Empresa B", roleName: "Administrador", permissions: ADMIN },
      ],
    },
  ];
  const sessions = new Map<string, string>(); // token -> userId
  const keys = new Map<string, Key>(); // key -> data
  const customers = {
    [TA]: [{ id: "c-a1", name: "Cliente da A" }],
    [TB]: [{ id: "c-b1", name: "Cliente da B" }],
  } as Record<string, { id: string; name: string }[]>;
  const log: { method: string; path: string; auth?: string; acting?: string; tenant?: string }[] = [];

  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = chunks.length
      ? (JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown>)
      : {};
    const u = new URL(req.url ?? "/", "http://x");
    const bearer = req.headers.authorization?.replace(/^Bearer /, "");
    const acting = req.headers["x-acting-user-id"] as string | undefined;
    const tenantHdr = req.headers["x-tenant-id"] as string | undefined;
    log.push({ method: req.method!, path: u.pathname, auth: bearer?.slice(0, 8), acting, tenant: tenantHdr });
    const send = (s: number, b: unknown, h: Record<string, string> = {}) => {
      res.writeHead(s, { "content-type": "application/json", ...h });
      res.end(JSON.stringify(b));
    };
    // resolve credencial
    let user: User | undefined;
    let key: Key | undefined;
    if (bearer?.startsWith("sci_svc_")) {
      key = keys.get(bearer);
      if (!key || key.revoked) return send(401, { message: "unauthorized" });
      user = users.find(
        (x) =>
          (x.id === acting || x.email === acting) && x.memberships.some((m) => m.tenantId === key!.tenantId),
      );
      if (!user) return send(403, { message: "acting user" });
      if (tenantHdr && tenantHdr !== key.tenantId) return send(403, { message: "outra empresa" });
    } else if (bearer) {
      user = users.find((x) => x.id === sessions.get(bearer));
    }
    const p = u.pathname;
    if (p === "/v1/auth/login" && req.method === "POST") {
      const found = users.find((x) => x.email === body.email && x.password === body.password);
      if (!found) return send(401, { message: "E-mail ou senha inválidos" });
      const t = randomBytes(16).toString("hex");
      sessions.set(t, found.id);
      return send(200, { user: {} }, { "set-cookie": `sci_session=${t}; Path=/; HttpOnly` });
    }
    if (!user) return send(401, { message: "unauthorized" });
    if (p === "/v1/auth/logout") {
      if (key) return send(403, {});
      sessions.delete(bearer!);
      res.writeHead(204).end();
      return;
    }
    if (p === "/v1/auth/me") {
      const ms = key
        ? user.memberships
            .filter((m) => m.tenantId === key!.tenantId)
            .map((m) => ({ ...m, permissions: m.permissions.filter((x) => key!.permissions.includes(x)) }))
        : user.memberships;
      return send(200, {
        id: user.id,
        email: user.email,
        name: user.name,
        isPlatformAdmin: false,
        memberships: ms,
      });
    }
    if (p === "/v1/service-keys" && req.method === "POST") {
      if (key) return send(403, {});
      const m = user.memberships.find((x) => x.tenantId === tenantHdr);
      if (!m || !m.permissions.includes("integrations.manage"))
        return send(403, { message: "Permissão necessária" });
      const k = `sci_svc_${randomBytes(16).toString("hex")}`;
      const id = randomBytes(8).toString("hex");
      keys.set(k, { id, tenantId: m.tenantId, permissions: body.permissions as string[], revoked: false });
      return send(201, { id, key: k });
    }
    if (p === "/v1/customers" && req.method === "GET") {
      const tenant = key?.tenantId ?? tenantHdr!;
      const items = (customers[tenant] ?? []).map((c) => ({
        ...c,
        segment: null,
        ownerName: null,
        mrrCents: null,
        status: "active",
        createdAt: "2026-01-01",
        updatedAt: "2026-01-01",
      }));
      return send(200, { items, total: items.length });
    }
    return send(404, { message: "não existe" });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/v1`,
    TA,
    TB,
    users,
    keys,
    sessions,
    log,
    revokeAllKeys: () => keys.forEach((k) => (k.revoked = true)),
    close: () =>
      new Promise<void>((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
}
