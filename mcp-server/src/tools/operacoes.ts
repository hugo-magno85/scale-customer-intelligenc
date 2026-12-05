import { z } from "zod";
import { DateOnly, Id, Reais, Text } from "../schemas/common.js";
import { CrmService } from "../services/crm.js";
import { brl, toCents } from "../utils/format.js";
import { defineTool } from "./registry.js";

const STATUS_LABEL = { active: "ativo", churned: "cancelado (churn)", paused: "pausado" } as const;

export const criarCliente = defineTool({
  name: "criar_cliente",
  title: "Criar cliente",
  description:
    "Cadastra um novo cliente (empresa) na carteira. Antes, use buscar_clientes para evitar duplicidade.",
  scope: "clientes:escrever",
  kind: "write",
  input: {
    nome: Text(200),
    segmento: z.string().trim().max(120).optional(),
    mrr: Reais.optional().describe("Receita recorrente mensal em reais, se conhecida (não invente)"),
    responsavel_id: Id.optional().describe("Id do usuário responsável"),
  },
  async run(a, c, d) {
    const r = await d.adapter.createCustomer(c, {
      name: a.nome,
      segment: a.segmento,
      mrrCents: toCents(a.mrr),
      ownerUserId: a.responsavel_id,
    });
    return { summary: `Cliente "${r.name}" criado (id ${r.id}).`, data: { cliente: r } };
  },
});

export const atualizarCliente = defineTool({
  name: "atualizar_cliente",
  title: "Atualizar cliente",
  description:
    "Altera dados de um cliente: nome, segmento, MRR, responsável ou status. " +
    "Mudar o status para churned (cancelado) ou paused é crítico e exige confirmação do usuário.",
  scope: "clientes:escrever",
  kind: "write",
  input: {
    cliente_id: Id,
    nome: Text(200).optional(),
    segmento: z.string().trim().max(120).nullable().optional(),
    mrr: Reais.nullable().optional(),
    status: z.enum(["active", "churned", "paused"]).optional(),
    responsavel_id: Id.nullable().optional(),
  },
  critical: (a) =>
    a.status && a.status !== "active" ? `marcar o cliente como ${STATUS_LABEL[a.status]}` : null,
  describe: (a) =>
    `atualizar o cliente ${a.cliente_id}: ${Object.entries(a)
      .filter(([k, v]) => k !== "cliente_id" && v !== undefined)
      .map(([k, v]) => `${k}=${JSON.stringify(v)}`)
      .join(", ")}`,
  async run(a, c, d) {
    const fields = {
      name: a.nome,
      segment: a.segmento,
      mrrCents: toCents(a.mrr),
      status: a.status,
      ownerUserId: a.responsavel_id,
    };
    if (Object.values(fields).every((v) => v === undefined))
      return { summary: "Nada para alterar.", data: { alterado: false } };
    const r = await d.adapter.updateCustomer(c, a.cliente_id, fields);
    return { summary: `Cliente "${r.name}" atualizado.`, data: { cliente: r } };
  },
});

export const criarNegocio = defineTool({
  name: "criar_negocio",
  title: "Criar negócio",
  description:
    "Cria um negócio (card) no funil, ligado a um cliente. Funil e etapa aceitam id ou nome; sem etapa, entra na " +
    "primeira etapa em andamento. Use buscar_negocios com incluir_funis=true para ver funis e etapas.",
  scope: "negocios:escrever",
  kind: "write",
  input: {
    titulo: Text(160),
    cliente_id: Id,
    funil: z.string().trim().max(100).optional().describe("Id ou nome do funil"),
    etapa: z.string().trim().max(100).optional().describe("Id ou nome da etapa"),
    valor: Reais.optional(),
    previsao_fechamento: DateOnly.optional(),
    descricao: z.string().trim().max(5000).optional(),
    responsavel_id: Id.optional(),
  },
  async run(a, c, d) {
    const r = await new CrmService(d.adapter).createDeal(c, {
      title: a.titulo,
      customerId: a.cliente_id,
      funil: a.funil,
      etapa: a.etapa,
      amountCents: toCents(a.valor),
      expectedCloseDate: a.previsao_fechamento,
      description: a.descricao,
      ownerUserId: a.responsavel_id,
    });
    return {
      summary: `Negócio "${r.title}" criado em ${r.pipelineName ?? "funil"} › ${r.stageName ?? "etapa"} (${brl(r.amountCents)}).`,
      data: { negocio: r },
    };
  },
});

export const atualizarNegocio = defineTool({
  name: "atualizar_negocio",
  title: "Atualizar negócio",
  description:
    "Altera um negócio: título, valor, previsão, descrição, responsável ou etapa (id ou nome; mover para etapa de " +
    "ganho/perdido fecha o negócio). Negócios de funis espelhados de outro CRM não podem ser alterados por aqui.",
  scope: "negocios:escrever",
  kind: "write",
  input: {
    negocio_id: Id,
    titulo: Text(160).optional(),
    etapa: z.string().trim().max(100).optional(),
    valor: Reais.nullable().optional(),
    previsao_fechamento: DateOnly.nullable().optional(),
    descricao: z.string().trim().max(5000).nullable().optional(),
    responsavel_id: Id.nullable().optional(),
  },
  async run(a, c, d) {
    const r = await new CrmService(d.adapter).updateDeal(c, a.negocio_id, {
      title: a.titulo,
      etapa: a.etapa,
      amountCents: toCents(a.valor),
      expectedCloseDate: a.previsao_fechamento,
      description: a.descricao,
      ownerUserId: a.responsavel_id,
    });
    return {
      summary: `Negócio "${r.title}" atualizado (etapa ${r.stageName ?? "?"}, status ${r.status}).`,
      data: { negocio: r },
    };
  },
});

export const criarTarefa = defineTool({
  name: "criar_tarefa",
  title: "Criar tarefa",
  description: "Cria uma tarefa, opcionalmente ligada a um cliente, com prazo, prioridade e responsável.",
  scope: "tarefas:escrever",
  kind: "write",
  input: {
    titulo: z.string().trim().min(2).max(300),
    descricao: z.string().trim().max(2000).optional(),
    cliente_id: Id.optional(),
    prazo: DateOnly.optional(),
    prioridade: z.enum(["high", "medium", "low"]).default("medium"),
    responsavel_id: Id.optional(),
  },
  async run(a, c, d) {
    const r = await d.adapter.createTask(c, {
      title: a.titulo,
      description: a.descricao,
      customerId: a.cliente_id,
      dueDate: a.prazo,
      priority: a.prioridade,
      ownerUserId: a.responsavel_id,
    });
    return { summary: `Tarefa "${r.title}" criada (id ${r.id}).`, data: { tarefa: r } };
  },
});

export const atualizarTarefa = defineTool({
  name: "atualizar_tarefa",
  title: "Atualizar tarefa",
  description:
    "Altera uma tarefa: título, status (pending, in_progress, done, cancelled), prazo, prioridade ou responsável. " +
    "Cancelar uma tarefa exige confirmação do usuário.",
  scope: "tarefas:escrever",
  kind: "write",
  input: {
    tarefa_id: Id,
    titulo: z.string().trim().min(2).max(300).optional(),
    status: z.enum(["pending", "in_progress", "done", "cancelled"]).optional(),
    prazo: DateOnly.nullable().optional(),
    prioridade: z.enum(["high", "medium", "low"]).optional(),
    responsavel_id: Id.nullable().optional(),
  },
  critical: (a) => (a.status === "cancelled" ? "cancelar a tarefa" : null),
  describe: (a) => `atualizar a tarefa ${a.tarefa_id}${a.status ? ` para o status ${a.status}` : ""}`,
  async run(a, c, d) {
    const fields = {
      title: a.titulo,
      status: a.status,
      dueDate: a.prazo,
      priority: a.prioridade,
      ownerUserId: a.responsavel_id,
    };
    if (Object.values(fields).every((v) => v === undefined))
      return { summary: "Nada para alterar.", data: { alterado: false } };
    const r = await d.adapter.updateTask(c, a.tarefa_id, fields);
    return { summary: `Tarefa "${r.title}" atualizada (status ${r.status}).`, data: { tarefa: r } };
  },
});
