/**
 * Permissões por ferramenta. Cada ferramenta declara o escopo que exige; o token do usuário
 * carrega escopos diretos (`scope`) e/ou papéis (`roles`) que se expandem em escopos.
 */
export const SCOPES = {
  "clientes:ler": "Consultar clientes",
  "clientes:escrever": "Criar e alterar clientes",
  "contatos:ler": "Consultar contatos",
  "negocios:ler": "Consultar negócios e funis",
  "negocios:escrever": "Criar e alterar negócios",
  "tarefas:ler": "Consultar tarefas",
  "tarefas:escrever": "Criar e alterar tarefas",
  "indicadores:ler": "Consultar indicadores e relatórios",
  "historico:ler": "Consultar histórico de clientes",
  "inteligencia:ler": "Análises de churn, saúde e performance",
} as const;
export type Scope = keyof typeof SCOPES;
export const ALL_SCOPES = Object.keys(SCOPES) as Scope[];

const READ: Scope[] = ALL_SCOPES.filter((s) => s.endsWith(":ler"));

/** Papéis prontos. Um token pode combinar papéis e escopos avulsos. */
export const ROLES: Record<string, Scope[]> = {
  leitor: READ,
  operador: [...READ, "clientes:escrever", "negocios:escrever", "tarefas:escrever"],
  gestor: ALL_SCOPES,
  admin: ALL_SCOPES,
};

export function isScope(v: string): v is Scope {
  return v in SCOPES;
}

/** Expande papéis + escopos em um conjunto de escopos válidos (desconhecidos são ignorados). */
export function expandScopes(roles: string[], scopes: string[]): Set<string> {
  const out = new Set<string>();
  for (const r of roles) for (const s of ROLES[r] ?? []) out.add(s);
  for (const s of scopes) if (isScope(s)) out.add(s);
  return out;
}
