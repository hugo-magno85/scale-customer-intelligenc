import { z } from "zod";

/**
 * Módulos que o cliente contrata, juntos ou separados.
 * - assistant: Scale Assistant — calls com a extensão, playbooks e análise das reuniões.
 * - hub: Customer Health Hub — dashboard, carteira, saúde, churn, expansão, tarefas e relatórios.
 * Carteira, integrações e configurações são comuns aos dois.
 */
export const MODULES = ["assistant", "hub"] as const;
export type Module = (typeof MODULES)[number];
export const ModuleSchema = z.enum(MODULES);

/** Lista de módulos de um tenant: ao menos um, sem repetição. */
export const ModuleList = z
  .array(ModuleSchema)
  .min(1, "escolha ao menos um módulo")
  .transform((ms) => MODULES.filter((m) => ms.includes(m)));

export const MODULE_INFO: Record<Module, { label: string; tagline: string; features: string[] }> = {
  assistant: {
    label: "Scale Assistant",
    tagline: "Inteligência durante as calls com os clientes.",
    features: [
      "Extensão no Meet, Teams e Zoom com perguntas no momento certo",
      "Playbooks e metodologia da sua empresa",
      "Análise de cada reunião com riscos, oportunidades e próximos passos",
    ],
  },
  hub: {
    label: "Customer Health Hub",
    tagline: "Saúde da carteira e receita em risco num só lugar.",
    features: [
      "Dashboard executivo da carteira",
      "Customer Health, Churn Radar e oportunidades de expansão",
      "Tarefas e relatórios para agir antes do cancelamento",
    ],
  },
};

/**
 * Módulo exigido por cada rota da API (padrão do Fastify, já com o prefixo /v1).
 * Rotas que não aparecem aqui são comuns (carteira, CRM, usuários, auditoria, tarefas).
 * A ordem importa: a primeira regra que casar vale.
 */
const ROUTE_MODULES: [RegExp, Module][] = [
  [/^\/v1\/customers\/[^/]+\/health(\/|$)/, "hub"],
  [/^\/v1\/(meetings|playbooks|playbook-versions|skill)(\/|$)/, "assistant"],
  [/^\/v1\/(health|churn-signals|opportunities|reports|dashboard|settings\/health)(\/|$)/, "hub"],
];

export function moduleForRoute(routeUrl: string | undefined): Module | null {
  if (!routeUrl) return null;
  for (const [re, m] of ROUTE_MODULES) if (re.test(routeUrl)) return m;
  return null;
}

export function isModule(value: string): value is Module {
  return (MODULES as readonly string[]).includes(value);
}
