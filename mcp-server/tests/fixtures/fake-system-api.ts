/**
 * API FALSA usada SOMENTE nos testes automatizados. Implementa o contrato genérico
 * (docs/CONTRATO-API.md) com dados em memória separados por empresa. Nunca é usada em execução real.
 */
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface RecordedRequest {
  method: string;
  path: string;
  query: Record<string, string>;
  headers: Record<string, string | string[] | undefined>;
  body: unknown;
}

type Row = Record<string, unknown> & { id: string; tenantId: string };

export interface FakeApi {
  url: string;
  requests: RecordedRequest[];
  /** Comportamento forçado para a próxima(s) chamada(s). */
  behavior: { status?: number; failTimes?: number; delayMs?: number; leakTenant?: string; nonJson?: boolean };
  data: { customers: Row[]; tasks: Row[]; deals: Row[] };
  close(): Promise<void>;
}

export async function startFakeApi(expectedKey = "chave-de-teste"): Promise<FakeApi> {
  const requests: RecordedRequest[] = [];
  const behavior: FakeApi["behavior"] = {};
  const data: FakeApi["data"] = {
    customers: [
      {
        id: "c1",
        tenantId: "empresa-a",
        name: "Padaria Aurora",
        segment: "Varejo",
        status: "active",
        mrrCents: 150000,
      },
      {
        id: "c2",
        tenantId: "empresa-a",
        name: "Clínica Boa Vida",
        segment: "Saúde",
        status: "active",
        mrrCents: 320000,
      },
      {
        id: "c9",
        tenantId: "empresa-b",
        name: "Cliente da Empresa B",
        segment: null,
        status: "active",
        mrrCents: 99900,
      },
    ],
    tasks: [
      { id: "t1", tenantId: "empresa-a", title: "Ligar para a Aurora", status: "pending", customerId: "c1" },
    ],
    deals: [],
  };
  let seq = 100;

  const send = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };

  const server = http.createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks).toString("utf8");
    const u = new URL(req.url ?? "/", "http://x");
    const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : undefined;
    requests.push({
      method: req.method ?? "",
      path: u.pathname,
      query: Object.fromEntries(u.searchParams),
      headers: req.headers,
      body,
    });

    if (behavior.delayMs) await new Promise((r) => setTimeout(r, behavior.delayMs));
    if (behavior.failTimes && behavior.failTimes > 0) {
      behavior.failTimes--;
      return send(res, behavior.status ?? 500, { message: "falha simulada" });
    }
    if (behavior.status) return send(res, behavior.status, { message: "erro simulado" });
    if (behavior.nonJson) {
      res.writeHead(200, { "content-type": "text/html" });
      return res.end("<html>proxy</html>");
    }
    if (req.headers.authorization !== `Bearer ${expectedKey}`)
      return send(res, 401, { message: "unauthorized" });
    const tenant = String(req.headers["x-tenant-id"] ?? "");
    if (!tenant) return send(res, 400, { message: "tenant obrigatório" });
    const mine = (rows: Row[]) => rows.filter((r) => r.tenantId === tenant);
    const leak = (items: Row[]) =>
      behavior.leakTenant
        ? [
            ...items,
            {
              id: "x",
              tenantId: behavior.leakTenant,
              name: "VAZAMENTO",
              title: "VAZAMENTO",
              status: "active",
            },
          ]
        : items;

    const m = req.method;
    const p = u.pathname;
    let mm: RegExpExecArray | null;
    if (m === "GET" && p === "/customers") {
      const q = (u.searchParams.get("q") ?? "").toLowerCase();
      const items = mine(data.customers).filter((c) => String(c.name).toLowerCase().includes(q));
      return send(res, 200, { items: leak(items), total: items.length });
    }
    if (m === "POST" && p === "/customers") {
      const row = { id: `c${++seq}`, tenantId: tenant, status: "active", ...(body ?? {}) } as Row;
      data.customers.push(row);
      return send(res, 201, row);
    }
    if ((mm = /^\/customers\/([^/]+)$/.exec(p))) {
      const row = mine(data.customers).find((c) => c.id === decodeURIComponent(mm![1]!));
      if (!row) return send(res, 404, { message: "não encontrado" });
      if (m === "PATCH") Object.assign(row, body);
      return send(res, 200, row);
    }
    if (m === "GET" && p === "/tasks")
      return send(res, 200, { items: leak(mine(data.tasks)), total: mine(data.tasks).length });
    if (m === "POST" && p === "/tasks") {
      const row = { id: `t${++seq}`, tenantId: tenant, status: "pending", ...(body ?? {}) } as Row;
      data.tasks.push(row);
      return send(res, 201, row);
    }
    if ((mm = /^\/tasks\/([^/]+)$/.exec(p)) && m === "PATCH") {
      const row = mine(data.tasks).find((c) => c.id === mm![1]);
      if (!row) return send(res, 404, { message: "não encontrado" });
      Object.assign(row, body);
      return send(res, 200, row);
    }
    if (m === "GET" && p === "/indicators")
      return send(res, 200, {
        periodFrom: u.searchParams.get("from"),
        periodTo: u.searchParams.get("to"),
        items: [
          {
            key: "active_customers",
            label: "Clientes ativos",
            value: mine(data.customers).length,
            unit: "count",
            previous: null,
            source: "teste",
          },
        ],
      });
    return send(res, 404, { message: `rota ${m} ${p} não existe na API falsa` });
  });

  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    behavior,
    data,
    close: () =>
      new Promise((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
}
