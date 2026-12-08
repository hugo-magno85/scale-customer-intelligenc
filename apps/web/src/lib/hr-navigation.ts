import {
  Award,
  BarChart3,
  Bot,
  Briefcase,
  ClipboardCheck,
  Compass,
  Gauge,
  GraduationCap,
  Grid3x3,
  MessageSquareHeart,
  Settings,
  Smile,
  Target,
  TrendingUp,
  Users,
  type LucideIcon,
} from "lucide-react";

export interface HrNavItem {
  slug: string;
  href: string;
  label: string;
  icon: LucideIcon;
  /** Etapa do plano do módulo RH em que o item passa a funcionar. */
  stage: number;
  description: string;
}

const item = (
  slug: string,
  label: string,
  icon: LucideIcon,
  stage: number,
  description: string,
): HrNavItem => ({
  slug,
  href: slug ? `/app/rh/${slug}` : "/app/rh",
  label,
  icon,
  stage,
  description,
});

/** Última etapa do plano do RH já entregue; itens de etapas posteriores aparecem marcados. */
export const HR_DELIVERED_STAGE = 3;

/** Os 15 itens do módulo RH | Gestão de Pessoas, na ordem do menu. */
export const HR_NAV: HrNavItem[] = [
  item("", "Dashboard RH", Gauge, 1, "Quadro, movimentações e qualidade do cadastro."),
  item("colaboradores", "Colaboradores", Users, 1, "Fichas, vínculo com o usuário e histórico."),
  item(
    "cargos",
    "Cargos e Competências",
    Briefcase,
    1,
    "Departamentos, cargos e competências esperadas por cargo.",
  ),
  item(
    "perfil-comportamental",
    "Perfil Comportamental",
    Compass,
    2,
    "Autoavaliação comportamental própria (inspirada em DISC), para desenvolvimento. Nunca decide contratação, promoção ou desligamento.",
  ),
  item(
    "pdi",
    "PDI",
    TrendingUp,
    2,
    "Plano de desenvolvimento individual com ações que viram tarefas no SCI.",
  ),
  item(
    "avaliacao",
    "Avaliação de Desempenho",
    ClipboardCheck,
    3,
    "Ciclos com autoavaliação e avaliação do gestor; a nota do gestor só aparece concluída.",
  ),
  item(
    "9box",
    "Matriz 9Box",
    Grid3x3,
    3,
    "Desempenho × potencial para a liderança; ninguém vê a própria posição.",
  ),
  item(
    "feedbacks",
    "Feedbacks",
    MessageSquareHeart,
    2,
    "Feedbacks nascem como rascunho e só chegam à pessoa depois de revisados e compartilhados.",
  ),
  item(
    "clima",
    "Pesquisa de Clima",
    Smile,
    4,
    "Clima, pulse e eNPS anônimos, sem resultados de grupos pequenos.",
  ),
  item(
    "treinamentos",
    "Treinamentos",
    GraduationCap,
    2,
    "Catálogo ligado às competências e inscrições da equipe.",
  ),
  item(
    "metas",
    "Gestão de Metas",
    Target,
    3,
    "Metas individuais com meta, realizado e atingimento; a pessoa atualiza o realizado.",
  ),
  item(
    "produtividade",
    "Produtividade e Atividades",
    BarChart3,
    6,
    "Atividades e tarefas em contexto; volume de tarefas nunca é lido isoladamente como produtividade.",
  ),
  item("analytics", "People Analytics", Award, 6, "Indicadores de pessoas cruzando os módulos."),
  item(
    "assistente",
    "Assistente IA de RH",
    Bot,
    5,
    "Scale AI | People Intelligence: responde com os dados registrados e as mesmas permissões.",
  ),
  item("configuracoes", "Configurações", Settings, 6, "Retenção e exclusão de dados, escalas e modelos."),
];
