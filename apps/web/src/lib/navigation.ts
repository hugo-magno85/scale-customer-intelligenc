import type { Module, Permission } from "@sci/contracts";
import {
  Activity,
  BookOpen,
  Building2,
  ClipboardList,
  Gauge,
  HeartPulse,
  LineChart,
  Plug,
  Radar,
  Settings,
  TrendingUp,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  permission: Permission;
  /** Módulo contratado que libera a tela; "shared" vale para os dois. */
  module: Module | "shared";
  /** Etapa do roadmap em que o módulo passa a ter funcionalidade real. */
  stage: number;
  description: string;
}

export const NAV: NavItem[] = [
  {
    href: "/app/dashboard",
    module: "hub",
    label: "Dashboard Executivo",
    icon: Gauge,
    permission: "reports.read",
    stage: 1,
    description: "Visão consolidada da carteira.",
  },
  {
    href: "/app/carteira",
    module: "shared",
    label: "Carteira de Clientes",
    icon: Building2,
    permission: "customers.read",
    stage: 1,
    description: "Clientes, contatos e histórico.",
  },
  {
    href: "/app/calls",
    module: "assistant",
    label: "Assistente de Calls",
    icon: Activity,
    permission: "meetings.read",
    stage: 3,
    description: "Reuniões acompanhadas pelo Scale Assistant.",
  },
  {
    href: "/app/playbooks",
    module: "assistant",
    label: "Playbooks e Conhecimento",
    icon: BookOpen,
    permission: "playbooks.read",
    stage: 2,
    description: "Metodologia da sua empresa e skill de CS.",
  },
  {
    href: "/app/health",
    module: "hub",
    label: "Customer Health",
    icon: HeartPulse,
    permission: "analyses.read",
    stage: 1,
    description: "Saúde de cada cliente com fatores explicáveis.",
  },
  {
    href: "/app/churn",
    module: "hub",
    label: "Churn Radar",
    icon: Radar,
    permission: "analyses.read",
    stage: 1,
    description: "Sinais de risco identificados nas reuniões.",
  },
  {
    href: "/app/expansao",
    module: "hub",
    label: "Oportunidades de Expansão",
    icon: TrendingUp,
    permission: "analyses.read",
    stage: 1,
    description: "Upsell, cross-sell e novas necessidades.",
  },
  {
    href: "/app/planos",
    module: "hub",
    label: "Tarefas",
    icon: ClipboardList,
    permission: "action_plans.read",
    stage: 1,
    description: "Tarefas geradas a partir das análises.",
  },
  {
    href: "/app/relatorios",
    module: "hub",
    label: "Relatórios e Indicadores",
    icon: LineChart,
    permission: "reports.read",
    stage: 1,
    description: "Evolução da carteira e exportações.",
  },
  {
    href: "/app/integracoes",
    module: "shared",
    label: "Integrações",
    icon: Plug,
    permission: "integrations.read",
    stage: 1,
    description: "Bitrix24, Pipedrive, RD Station CRM e Zoho CRM.",
  },
  {
    href: "/app/configuracoes",
    module: "shared",
    label: "Configurações",
    icon: Settings,
    permission: "users.read",
    stage: 1,
    description: "Usuários, papéis, permissões e auditoria.",
  },
];

/** Primeira tela de cada módulo. */
export const MODULE_HOME: Record<Module, string> = {
  assistant: "/app/calls",
  hub: "/app/dashboard",
};

/** Item de menu da página atual (inclui subpáginas, ex.: /app/calls/123). */
export function navItemFor(pathname: string): NavItem | undefined {
  return NAV.find((n) => pathname === n.href || pathname.startsWith(`${n.href}/`));
}
