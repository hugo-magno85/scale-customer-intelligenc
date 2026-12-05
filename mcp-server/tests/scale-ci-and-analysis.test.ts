import { spawn } from "node:child_process";
import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { analyzeChurn, analyzeDeals } from "../src/services/intelligence.js";
import type { Deal } from "../src/types/domain.js";
import { connect, identityFor, testEnv, tokenFor } from "./helpers.js";

/** Stub de fetch com respostas no formato da API do Scale Customer Intelligence (somente teste). */
function sciFetch(
  routes: Record<string, unknown>,
  seen: { url: string; headers: Headers; method: string; body?: string }[],
) {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(input));
    seen.push({
      url: u.pathname + u.search,
      headers: new Headers(init?.headers),
      method: init?.method ?? "GET",
      body: init?.body as string,
    });
    const key = `${init?.method ?? "GET"} ${u.pathname}`;
    if (!(key in routes)) return new Response(JSON.stringify({ message: "not found" }), { status: 404 });
    return new Response(JSON.stringify(routes[key]), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
}

describe("adaptador Scale Customer Intelligence", () => {
  const env = testEnv({ SYSTEM_API_URL: "https://api-ci.exemplo.com", SYSTEM_API_PROFILE: "scale-ci" });

  it("mapeia clientes, indicadores e health da API existente", async () => {
    const seen: Parameters<typeof sciFetch>[1] = [];
    const fetchImpl = sciFetch(
      {
        "GET /customers": {
          items: [
            {
              id: "c1",
              name: "Aurora",
              segment: null,
              ownerName: "Ana",
              mrrCents: 1000,
              status: "active",
              createdAt: "2026-01-01",
              updatedAt: "2026-01-02",
            },
          ],
          total: 1,
        },
        "GET /reports/bi": {
          period: { from: "2026-11-01", to: "2026-11-30" },
          kpis: [
            {
              key: "revenue_at_risk",
              value: 50000,
              comparison: { previous: 40000 },
              source: "churn_signals",
            },
          ],
        },
        "GET /health/customers": [
          {
            customerId: "c1",
            customerName: "Aurora",
            score: 42,
            classification: "high_risk",
            trend: -10,
            lastMeetingAt: null,
            openRisks: 2,
            mrrCents: 1000,
          },
        ],
        "GET /churn-signals": [
          {
            id: "s1",
            customerId: "c1",
            customerName: "Aurora",
            factorLabel: "Baixo engajamento",
            severity: "high",
            status: "open",
            recommendation: "Ligar",
            revenueAtRiskCents: 1000,
            lastSeenAt: "2026-11-20",
          },
        ],
      },
      seen,
    );
    const app = buildApp(env, { fetchImpl });
    expect(app.deps.adapter.name).toBe("scale-ci");
    const s = await connect(env, await identityFor(env, { tenant: "tenant-uuid" }), app);
    const c = await s.call("buscar_clientes", { busca: "aur" });
    expect(c.structuredContent?.clientes[0]).toMatchObject({ id: "c1", name: "Aurora", mrrCents: 1000 });
    expect(seen[0]!.headers.get("x-tenant-id")).toBe("tenant-uuid");
    const i = await s.call("consultar_indicadores", { de: "2026-11-01", ate: "2026-11-30" });
    expect(JSON.stringify(i.structuredContent)).toContain("Receita em risco");
    const ch = await s.call("analisar_churn", {});
    expect(ch.isError).toBeFalsy();
    expect(JSON.stringify(ch.structuredContent)).toContain("Baixo engajamento");
    await s.close();
  });

  it("operação que a API não oferece retorna erro explicativo", async () => {
    const app = buildApp(env, { fetchImpl: sciFetch({}, []) });
    const s = await connect(env, await identityFor(env), app);
    const r = await s.call("buscar_contatos", {});
    expect(r.isError).toBe(true);
    expect(r.structuredContent?.erro.codigo).toBe("VALIDATION");
    await s.close();
  });
});

describe("análises calculadas", () => {
  const deal = (o: Partial<Deal>): Deal =>
    ({
      id: "d",
      title: "N",
      customerId: null,
      customerName: null,
      pipelineId: null,
      pipelineName: null,
      stageId: null,
      stageName: "Proposta",
      status: "open",
      amountCents: 1000,
      ownerName: null,
      expectedCloseDate: null,
      createdAt: "2026-01-01",
      closedAt: null,
      stageChangedAt: null,
      customerHealth: null,
      ...o,
    }) as Deal;

  it("performance comercial usa só os dados recebidos e avisa quando a base é pequena", () => {
    const r = analyzeDeals(
      [
        deal({ id: "1" }),
        deal({ id: "2", status: "won", closedAt: "2026-02-10", amountCents: 3000 }),
        deal({ id: "3", status: "lost", closedAt: "2026-02-11" }),
      ],
      "2026-02-01",
      "2026-02-28",
      false,
    );
    expect(r.closed).toMatchObject({
      won: 1,
      lost: 1,
      winRate: 0.5,
      wonAmountCents: 3000,
      averageTicketCents: 3000,
    });
    expect(r.pipeline.openDeals).toBe(1);
    expect(r.notes.join(" ")).toMatch(/baixa confiabilidade/);
  });

  it("sem dados, não inventa taxas", () => {
    const r = analyzeDeals([], "2026-01-01", "2026-01-31", false);
    expect(r.closed.winRate).toBeNull();
    expect(r.closed.averageCycleDays).toBeNull();
    const c = analyzeChurn([], []);
    expect(c.revenueAtRiskCents).toBe(0);
    expect(c.customersAtRisk).toEqual([]);
  });
});

describe("transporte STDIO (processo real)", () => {
  it("sobe com MCP_LOCAL_TOKEN, responde initialize e recusa sem token", async () => {
    const env = testEnv();
    const { token } = await tokenFor(env);
    const run = (extra: Record<string, string>) =>
      new Promise<{ out: string; err: string; code: number | null }>((resolve) => {
        const p = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], {
          env: {
            PATH: process.env.PATH,
            NODE_ENV: "development",
            LOG_LEVEL: "error",
            MCP_AUTH_SECRET: env.MCP_AUTH_SECRET,
            ...extra,
          },
        });
        let out = "";
        let err = "";
        p.stdout.on("data", (d: Buffer) => {
          out += d.toString();
          if (out.includes("\n")) p.kill();
        });
        p.stderr.on("data", (d: Buffer) => (err += d.toString()));
        p.on("close", (code) => resolve({ out, err, code }));
        p.stdin.write(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "initialize",
            params: {
              protocolVersion: "2025-06-18",
              capabilities: {},
              clientInfo: { name: "t", version: "1" },
            },
          }) + "\n",
        );
        setTimeout(() => p.kill(), 8000);
      });
    const ok = await run({ MCP_LOCAL_TOKEN: token });
    const msg = JSON.parse(ok.out.split("\n")[0]!);
    expect(msg.result.serverInfo.name).toBe("scale-mcp-server");
    const bad = await run({ MCP_LOCAL_TOKEN: "invalido" });
    expect(bad.out).toBe("");
    expect(bad.err).toMatch(/Token inválido/);
    expect(bad.code).toBe(1);
  }, 20000);
});
