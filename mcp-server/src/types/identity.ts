/** Quem está chamando o MCP. Vem SEMPRE do token validado, nunca dos parâmetros das ferramentas. */
export interface Identity {
  /** ID do usuário no sistema (claim `sub`). */
  userId: string;
  /** Empresa (tenant) do usuário. Todas as chamadas à API usam este valor. */
  tenantId: string;
  name?: string;
  /** Permissões efetivas (escopos) já expandidas a partir de papéis. */
  scopes: Set<string>;
  /** ID do token (claim `jti`), para auditoria e revogação. */
  tokenId?: string;
  /** Origem da autenticação. */
  via: "stdio" | "http";
}
