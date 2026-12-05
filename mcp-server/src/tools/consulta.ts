import { z } from "zod";
import { DateOnly, Id, Limit } from "../schemas/common.js";
import { brl } from "../utils/format.js";
import { defineTool } from "./registry.js";

export const buscarClientes = defineTool({
  name: "buscar_clientes",
  title: "Buscar clientes",
  description:
    "Pesquisa clientes (empresas da carteira) da empresa do usuário por nome, com filtro opcional de status. " +
    "Use para descobrir o id de um cliente antes de consultar contatos, negócios, tarefas, histórico ou health score. " +
    "Valores monetários vêm em centavos (mrrCents).",
  scope: "clientes:ler",
  kind: "read",
  input: {
    busca: z.string().trim().max(200).optional().describe("Parte do nome do cliente"),
    status: z
      .enum(["active", "churned", "paused"])
      .optional()
      .describe("active=ativo, churned=cancelado, paused=pausado"),
    limite: Limit(20, 100),
    deslocamento: z.number().int().min(0).max(100000).default(0).describe("Para paginação"),
  },
  async run(a, c, d) {
    const r = await d.adapter.searchCustomers(c, {
      q: a.busca,
      status: a.status,
      limit: a.limite,
      offset: a.deslocamento,
    });
    return {
      summary: `${r.items.length} cliente(s) encontrado(s)${r.total != null ? ` de ${r.total}` : ""}.`,
      data: { clientes: r.items, total: r.total },
    };
  },
});

export const buscarContatos = defineTool({
  name: "buscar_contatos",
  title: "Buscar contatos",
  description:
    "Lista contatos (pessoas) de um cliente, com busca opcional por nome, e-mail ou cargo. " +
    "Informe cliente_id (obtido em buscar_clientes).",
  scope: "contatos:ler",
  kind: "read",
  input: {
    cliente_id: Id.optional().describe("Id do cliente"),
    busca: z.string().trim().max(200).optional(),
    limite: Limit(50, 200),
  },
  async run(a, c, d) {
    const r = await d.adapter.searchContacts(c, { customerId: a.cliente_id, q: a.busca, limit: a.limite });
    return { summary: `${r.items.length} contato(s).`, data: { contatos: r.items } };
  },
});

export const buscarNegocios = defineTool({
  name: "buscar_negocios",
  title: "Buscar negócios",
  description:
    "Pesquisa negócios (oportunidades/cards do funil) por título ou cliente, com filtros de cliente, funil e status " +
    "(open=em andamento, won=ganho, lost=perdido). Também retorna os funis e etapas disponíveis quando incluir_funis=true. " +
    "Valores em centavos (amountCents).",
  scope: "negocios:ler",
  kind: "read",
  input: {
    busca: z.string().trim().max(100).optional(),
    cliente_id: Id.optional(),
    funil_id: Id.optional(),
    status: z.enum(["open", "won", "lost"]).optional(),
    limite: Limit(25, 200),
    incluir_funis: z
      .boolean()
      .default(false)
      .describe("Inclui a lista de funis e etapas (útil antes de criar/mover negócios)"),
  },
  async run(a, c, d) {
    const [r, funis] = await Promise.all([
      d.adapter.searchDeals(c, {
        q: a.busca,
        customerId: a.cliente_id,
        pipelineId: a.funil_id,
        status: a.status,
        limit: a.limite,
      }),
      a.incluir_funis ? d.adapter.listPipelines(c) : Promise.resolve(undefined),
    ]);
    const total = r.items.reduce((s, x) => s + (x.amountCents ?? 0), 0);
    return {
      summary: `${r.items.length} negócio(s)${r.total != null ? ` de ${r.total}` : ""}, somando ${brl(total)}.`,
      data: { negocios: r.items, total: r.total, ...(funis ? { funis } : {}) },
    };
  },
});

export const buscarTarefas = defineTool({
  name: "buscar_tarefas",
  title: "Buscar tarefas",
  description:
    "Lista tarefas da empresa, opcionalmente de um cliente e por status " +
    "(pending, in_progress, done, overdue=atrasadas, cancelled).",
  scope: "tarefas:ler",
  kind: "read",
  input: {
    cliente_id: Id.optional(),
    status: z.enum(["pending", "in_progress", "done", "overdue", "cancelled"]).optional(),
    limite: Limit(30, 200),
  },
  async run(a, c, d) {
    const r = await d.adapter.searchTasks(c, { customerId: a.cliente_id, status: a.status, limit: a.limite });
    return { summary: `${r.items.length} tarefa(s).`, data: { tarefas: r.items, total: r.total } };
  },
});

export const consultarIndicadores = defineTool({
  name: "consultar_indicadores",
  title: "Consultar indicadores",
  description:
    "Retorna os indicadores consolidados da empresa no período (ex.: clientes ativos, health médio, receita em risco, " +
    "reuniões analisadas, tarefas pendentes), com o valor do período anterior para comparação. " +
    "Unidades: count (quantidade), cents (centavos), score_0_100, ratio (0–1).",
  scope: "indicadores:ler",
  kind: "read",
  input: { de: DateOnly.optional(), ate: DateOnly.optional() },
  async run(a, c, d) {
    const r = await d.adapter.getIndicators(c, { from: a.de, to: a.ate });
    return {
      summary: `${r.items.length} indicador(es) de ${r.periodFrom ?? "?"} a ${r.periodTo ?? "?"}.`,
      data: { indicadores: r },
    };
  },
});

export const consultarHistorico = defineTool({
  name: "consultar_historico",
  title: "Consultar histórico do cliente",
  description:
    "Linha do tempo de um cliente, do mais recente para o mais antigo: reuniões, evolução do health score, " +
    "negócios criados/fechados e tarefas criadas/concluídas.",
  scope: "historico:ler",
  kind: "read",
  input: { cliente_id: Id, limite: Limit(50, 200) },
  async run(a, c, d) {
    const r = await d.adapter.getCustomerHistory(c, a.cliente_id, a.limite);
    return { summary: `${r.length} evento(s) no histórico.`, data: { eventos: r } };
  },
});
