# Scale MCP Server

Servidor MCP (Model Context Protocol) próprio que conecta o sistema da empresa ao Claude.
Ele expõe ferramentas para consulta, operação e inteligência. Cada chamada é autenticada, autorizada,
isolada por empresa e auditada.

- **Transportes:** STDIO (Claude Desktop/Claude Code local) e Streamable HTTP (uso remoto).
- **Stack:** Node.js 22, TypeScript, SDK oficial `@modelcontextprotocol/sdk`, Zod e `jose` (JWT).
- **Integração:** somente pela API REST do sistema, por meio de um adaptador configurável. Não há
  acesso direto ao banco.
- **Sem simulação:** sem API configurada, as ferramentas respondem `NOT_CONFIGURED`. O servidor nunca
  inventa dados nem sucesso.

---

## 1. Visão geral e arquitetura

```
Claude (Desktop / claude.ai / Code)
        │  MCP (STDIO ou Streamable HTTP + Bearer)
        ▼
┌──────────────────────── scale-mcp-server ────────────────────────┐
│ transports/  stdio.ts · http.ts (sessões, HTTPS, rate limit,     │
│              DNS-rebinding, metadados OAuth)                     │
│ auth/        tokens.ts (HS256 próprio ou OAuth/JWKS)             │
│              permissions.ts (papéis → escopos)                   │
│ server.ts    1 instância McpServer POR sessão/identidade         │
│ tools/       registry.ts (escopo, validação Zod, confirmação,    │
│              auditoria) + consulta / operacoes / inteligencia    │
│ services/    crm.ts · intelligence.ts · reports.ts               │
│ integrations/ http-client.ts (timeout, retry, erros seguros)     │
│              tenant-guard.ts (bloqueia dado de outra empresa)    │
│              generic/ (contrato REST documentado)                │
│              scale-ci/ (API do Scale Customer Intelligence)      │
│ utils/       audit · confirm · logger · redact · errors          │
└───────────────────────────────────────────────────────────────────┘
        │  HTTPS + SYSTEM_API_KEY + x-tenant-id + x-acting-user-id
        ▼
   API REST do sistema (aplica as próprias regras e o isolamento)
```

Princípios:

1. **A empresa (tenant) vem só do token assinado.** Nenhuma ferramenta aceita parâmetro de empresa.
   O tenant segue para a API em `x-tenant-id`. Se a resposta trouxer registro com `tenantId` de outra
   empresa, ela é descartada por inteiro (`TENANT_MISMATCH`) e o incidente vai para o log.
2. **Autorização por ferramenta.** Cada ferramenta exige um escopo. O usuário só vê as ferramentas
   permitidas, e o escopo é conferido de novo na execução.
3. **Escritas seguras.** Operações críticas exigem confirmação em duas etapas. As escritas nunca são
   repetidas automaticamente (sem duplicidade), e há um modo somente leitura.
4. **Tudo auditado.** Cada chamada registra quem, empresa, ferramenta, resultado, duração e parâmetros
   (com segredos mascarados).

## 2. Ferramentas

| Ferramenta                       | Escopo                                                    | Tipo                                     | Parâmetros                                                                              |
| -------------------------------- | --------------------------------------------------------- | ---------------------------------------- | --------------------------------------------------------------------------------------- |
| `buscar_clientes`                | clientes:ler                                              | leitura                                  | busca, status, limite, deslocamento                                                     |
| `buscar_contatos`                | contatos:ler                                              | leitura                                  | cliente_id, busca, limite                                                               |
| `buscar_negocios`                | negocios:ler                                              | leitura                                  | busca, cliente_id, funil_id, status, limite, incluir_funis                              |
| `buscar_tarefas`                 | tarefas:ler                                               | leitura                                  | cliente_id, status, limite                                                              |
| `consultar_indicadores`          | indicadores:ler                                           | leitura                                  | de, ate                                                                                 |
| `consultar_historico`            | historico:ler                                             | leitura                                  | cliente_id, limite                                                                      |
| `criar_cliente`                  | clientes:escrever                                         | escrita                                  | nome, segmento, mrr, responsavel_id                                                     |
| `atualizar_cliente`              | clientes:escrever                                         | escrita (**crítica** se status ≠ active) | cliente_id, nome, segmento, mrr, status, responsavel_id                                 |
| `criar_negocio`                  | negocios:escrever                                         | escrita                                  | titulo, cliente_id, funil, etapa, valor, previsao_fechamento, descricao, responsavel_id |
| `atualizar_negocio`              | negocios:escrever                                         | escrita                                  | negocio_id, titulo, etapa, valor, previsao_fechamento, descricao, responsavel_id        |
| `criar_tarefa`                   | tarefas:escrever                                          | escrita                                  | titulo, descricao, cliente_id, prazo, prioridade, responsavel_id                        |
| `atualizar_tarefa`               | tarefas:escrever                                          | escrita (**crítica** ao cancelar)        | tarefa_id, titulo, status, prazo, prioridade, responsavel_id                            |
| `analisar_performance_comercial` | inteligencia:ler                                          | leitura                                  | de, ate, funil_id                                                                       |
| `analisar_churn`                 | inteligencia:ler                                          | leitura                                  | cliente_id                                                                              |
| `consultar_health_score`         | inteligencia:ler                                          | leitura                                  | cliente_id, limite                                                                      |
| `gerar_relatorio`                | indicadores:ler (+ inteligencia:ler para comercial/churn) | leitura                                  | tipo (executivo, comercial, churn), de, ate                                             |

Também há:

- **Recurso** `sistema://identidade`: usuário, empresa e permissões da conexão.
- **Prompts:** `revisao_da_carteira` e `preparar_reuniao_cliente`.

As análises são cálculos sobre dados reais (contagens, somas, taxas), sem estimativa por IA. Cada
análise informa a base usada e as limitações, por exemplo "poucos negócios fechados: baixa
confiabilidade".

Valores: nas entradas, em **reais** (`valor`, `mrr`); nas respostas, em **centavos** (`*Cents`).

### Confirmação de operações críticas

1. O Claude chama, por exemplo, `atualizar_cliente {cliente_id, status: "churned"}`.
2. Nada é executado. A resposta traz `status: "confirmacao_necessaria"`, o resumo e um código.
3. O Claude mostra o resumo ao usuário. Se o usuário concordar, o Claude repete a chamada com os
   **mesmos** parâmetros e `confirmacao: "<código>"`.

O código é um HMAC de (usuário, empresa, ferramenta, parâmetros, validade). Ele vale 5 minutos, serve
uma única vez e não funciona para outro pedido, usuário ou empresa. Com `MCP_CONFIRM_ALL_WRITES=true`,
toda escrita passa por esse fluxo.

### Papéis e escopos

| Papel              | Escopos                                                          |
| ------------------ | ---------------------------------------------------------------- |
| `leitor`           | todos os `:ler`                                                  |
| `operador`         | leitura + clientes:escrever, negocios:escrever, tarefas:escrever |
| `gestor` / `admin` | todos                                                            |

Um token pode combinar papéis e escopos avulsos, por exemplo `--roles leitor --scopes tarefas:escrever`.

## 3. Instalação

Requisitos: Node.js ≥ 20.18 (recomendado 22) e npm.

```bash
cd mcp-server
npm ci
npm run build
```

## 4. Configuração

Copie `.env.example` para `.env` e preencha. Nunca versione o `.env`. As principais variáveis:

| Variável                                      | Para quê                                                                           |
| --------------------------------------------- | ---------------------------------------------------------------------------------- |
| `MCP_TRANSPORT`                               | `stdio` ou `http`                                                                  |
| `MCP_PORT`, `MCP_HOST`                        | porta e interface do modo http                                                     |
| `MCP_PUBLIC_URL`                              | URL pública https (obrigatória em produção no modo http)                           |
| `MCP_AUTH_MODE`                               | `token` (emitido por este servidor) ou `oauth` (JWKS externo)                      |
| `MCP_AUTH_SECRET`                             | segredo HS256 com ≥ 32 caracteres (`openssl rand -base64 48`)                      |
| `MCP_LOCAL_TOKEN`                             | token do usuário no modo stdio                                                     |
| `MCP_REVOKED_TOKEN_IDS`                       | `jti` revogados, separados por vírgula                                             |
| `MCP_READ_ONLY` / `MCP_CONFIRM_ALL_WRITES`    | travas de escrita                                                                  |
| `MCP_AUDIT_LOG_FILE`                          | arquivo JSONL de auditoria (além do stderr)                                        |
| `SYSTEM_API_PROFILE`                          | `generic` ou `scale-ci`                                                            |
| `SYSTEM_API_URL`, `SYSTEM_API_KEY`            | API do sistema e credencial de serviço                                             |
| `SYSTEM_API_TIMEOUT_MS`, `SYSTEM_API_RETRIES` | timeout e repetições (só GET)                                                      |
| `SYSTEM_API_ENDPOINTS_FILE`                   | remapeia ou desativa endpoints do perfil generic (`config/endpoints.example.json`) |

A configuração é validada na inicialização. Um valor inválido impede o servidor de subir, com uma
mensagem clara e sem expor o valor.

### Emitir tokens de acesso (modo token)

```bash
MCP_AUTH_SECRET='<segredo>' npm run token:create -- --user ana@empresa --tenant <id-da-empresa> --roles operador --expires 30d
```

O token sai no stdout uma única vez. Guarde-o como segredo. O `jti` aparece no stderr: para revogar,
adicione-o em `MCP_REVOKED_TOKEN_IDS` e reinicie o servidor. Em produção, use
`npm run token:create:prod` (a partir do `dist`).

## 5. Execução local (STDIO) e Claude Desktop

1. `npm run build`
2. Gere um token (seção 4).
3. Edite o `claude_desktop_config.json`:
   - macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
   - Windows: `%APPDATA%\Claude\claude_desktop_config.json`

   Use o modelo em [`config/claude_desktop_config.example.json`](config/claude_desktop_config.example.json),
   entrada `scale-local`.

4. Reinicie o Claude Desktop. As ferramentas aparecem no menu de conectores.

Para Claude Code:

```bash
claude mcp add scale --env MCP_TRANSPORT=stdio --env MCP_AUTH_SECRET=... --env MCP_LOCAL_TOKEN=... --env SYSTEM_API_URL=... --env SYSTEM_API_KEY=... -- node /caminho/mcp-server/dist/index.js
```

Para depuração visual: `npm run inspect` (MCP Inspector).

## 6. Execução remota (Streamable HTTP)

Endpoints:

- `POST|GET|DELETE /mcp`: protocolo MCP. Exige `Authorization: Bearer <token>`.
- `GET /healthz`: saúde, sem autenticação e sem dados sensíveis.
- `GET /.well-known/oauth-protected-resource[/mcp]`: metadados RFC 9728, só no modo oauth.

Proteções:

- HTTPS obrigatório em produção, por TLS direto ou por proxy com `x-forwarded-proto=https` e
  `MCP_TRUST_PROXY=true`.
- Cada sessão fica presa ao usuário e à empresa que a abriram. Outro token recebe 403.
- Sessões expiram por inatividade (`MCP_SESSION_TTL_MINUTES`) e há um limite de sessões.
- Limite de requisições por usuário (429), corpo de no máximo 1 MB e validação de Host/Origin contra
  DNS rebinding.

Para conectar:

- **Claude Desktop (remoto):** entrada `scale-remoto` do exemplo, via `mcp-remote` com o cabeçalho Bearer.
- **Claude Code:**

  ```bash
  claude mcp add --transport http scale https://mcp.suaempresa.com.br/mcp --header "Authorization: Bearer <token>"
  ```

- **claude.ai, Claude Desktop e Claude Code por login (recomendado no SCI):** `MCP_LOGIN_PROVIDER=scale-ci`.
  O MCP vira servidor OAuth 2.1 e a pessoa só cola a URL `https://<domínio>/mcp` em Configurações →
  Conectores → Adicionar conector personalizado. Veja "Login com a conta do SCI" abaixo.
- **claude.ai com um provedor externo:** `MCP_AUTH_MODE=oauth` com um servidor OAuth 2.1/OIDC
  (Keycloak, Auth0, Cognito) que emita JWT RS256/ES256 com `aud = MCP_AUTH_AUDIENCE`, o claim de
  empresa (`MCP_OAUTH_TENANT_CLAIM`) e os escopos/papéis.

### Login com a conta do SCI (`MCP_LOGIN_PROVIDER=scale-ci`)

Endpoints publicados:

- `GET /.well-known/oauth-protected-resource/mcp` e `GET /.well-known/oauth-authorization-server`;
- `POST /oauth/register` (registro dinâmico; só aceita os redirects do Claude, loopback e
  `MCP_OAUTH_EXTRA_REDIRECT_URIS`);
- `GET|POST /oauth/authorize` (tela de login, escolha da empresa e autorização);
- `POST /oauth/token` (`authorization_code` com PKCE S256 e `refresh_token` rotativo);
- `POST /oauth/revoke`.

Fluxo:

1. A pessoa entra com e-mail e senha do SCI (limite de 10 tentativas por minuto por IP). A senha não
   é guardada e a sessão do SCI é encerrada no fim do fluxo.
2. Com mais de uma empresa, escolhe qual conectar.
3. Na primeira conexão da empresa, um admin (`integrations.manage`) autoriza e o MCP cria a chave de
   serviço "Claude (conector MCP)" com 1 ano de validade. Ela fica selada em `MCP_DATA_DIR`
   (AES-256-GCM, chave derivada de `MCP_AUTH_SECRET`). Sem chave, quem não é admin vê um aviso para
   chamar um admin.
4. O token de acesso dura `MCP_ACCESS_TOKEN_TTL_MINUTES`. O refresh dura até
   `MCP_REFRESH_TOKEN_TTL_DAYS`, é de uso único e revalida a pessoa no SCI a cada renovação: usuário
   desativado ou removido da empresa perde o acesso.
5. Os escopos saem das permissões reais da pessoa no SCI. Um analista só lê.

A chave revogada no SCI faz a próxima chamada falhar com 401. O MCP então apaga a chave guardada e
invalida os refresh tokens daquela empresa, e um admin precisa reconectar.

## 7. Publicação no servidor (Docker)

Veja [docs/PUBLICACAO.md](docs/PUBLICACAO.md) para o passo a passo completo: DNS, `.env`, compose,
Caddy ou Nginx com HTTPS, atualização e rollback. Em resumo:

```bash
cp .env.example .env   # preencher segredos no servidor
docker compose up -d --build
curl -fsS http://127.0.0.1:3333/healthz
```

A imagem é multi-stage, roda como usuário `node` (não root) e tem healthcheck. No compose, o sistema
de arquivos é somente leitura, as capabilities são removidas e a porta fica só em `127.0.0.1` (o TLS
termina no proxy).

## 8. Integração com o sistema (adaptadores)

- **`generic`:** a API do sistema implementa o contrato de [docs/CONTRATO-API.md](docs/CONTRATO-API.md).
  Os caminhos podem ser remapeados por JSON. Uma operação mapeada para `null` responde `NOT_CONFIGURED`.
- **`scale-ci`:** usa os endpoints que já existem no Scale Customer Intelligence, sem alterá-los. O
  mapeamento e as lacunas estão no mesmo documento.

Para um sistema novo, implemente `SystemAdapter` (`src/integrations/adapter.ts`) e registre-o em
`src/integrations/index.ts`. Para criar uma ferramenta, use `defineTool` (com escopo, entrada Zod e
`critical` quando for o caso) e inclua-a em `src/tools/index.ts`. Autorização, confirmação e auditoria
são aplicadas automaticamente.

## 9. Segurança

- **Credenciais:** ficam só em variáveis de ambiente no servidor. Nada é fixo no código, e o `.env`
  está no `.gitignore`.
- **Respostas ao Claude:** os erros trazem código e mensagem segura, nunca o corpo bruto do sistema,
  cabeçalhos ou credenciais.
- **Logs e auditoria:** mascaram chaves como senha, token, secret, api key, authorization, cookie e
  credential.
- **Tokens:**
  - assinatura, emissor, audiência e validade são verificados;
  - o algoritmo é restrito (sem `none`);
  - tokens podem ser revogados por `jti`;
  - token sem empresa é recusado.
- **API do sistema:** a credencial de serviço deve ter o menor privilégio possível. O sistema é quem
  aplica o isolamento principal pelo `x-tenant-id`; o guard do MCP é a defesa em profundidade.
- **Tokens do Claude:** prefira tokens curtos (`--expires 7d` ou `30d`) e um token por pessoa, para
  rastreabilidade.

## 10. Testes, monitoramento e manutenção

```bash
npm run typecheck
npm test        # 52 testes
npm run build
```

O que os testes cobrem:

- inicialização, listagem por papel, execução e validação de parâmetros;
- autenticação: token inválido, adulterado, expirado, revogado, sem tenant, `alg=none` e audiência errada;
- autorização na listagem e na execução;
- isolamento: dados por empresa, ausência de parâmetro de tenant, bloqueio de vazamento, id de outra
  empresa e sequestro de sessão HTTP;
- falhas da API: 401, 403, 404, 422, 500 com retry, não-JSON, fora do ar e timeout;
- escritas sem repetição, fluxo de confirmação, modo somente leitura, `NOT_CONFIGURED` e auditoria com
  mascaramento;
- transporte HTTP de ponta a ponta (cliente MCP real), Host/Origin, limite de corpo, rate limit,
  HTTPS atrás de proxy e metadados OAuth;
- STDIO em processo real.

A API usada nos testes é um **fixture de teste** (`tests/fixtures/fake-system-api.ts`) e nunca roda
em produção.

Para monitorar:

- `GET /healthz` (Docker healthcheck / uptime monitor);
- logs JSON no stderr (`docker compose logs -f mcp`);
- auditoria em `/data/audit.jsonl`. Alerte em `TENANT_MISMATCH`, em picos de `UNAUTHORIZED` e em
  `outcome: "denied"`.

### Premissas adotadas

- O sistema expõe uma API REST com credencial de serviço e aceita a empresa por cabeçalho. Se não
  aceitar, ajuste `SYSTEM_API_TENANT_HEADER` ou implemente um adaptador próprio.
- Os identificadores são strings opacas (`^[\w.:-]+$`).
- O modo token (JWT próprio) atende Claude Desktop e Claude Code. O claude.ai exige OAuth com um
  provedor externo, que não é embutido aqui para não reinventar um servidor de autorização.
- Os códigos de confirmação no modo oauth usam um segredo aleatório por processo. Com várias réplicas,
  defina `MCP_AUTH_SECRET` igual em todas.
- As sessões HTTP ficam em memória. Para várias réplicas, use afinidade de sessão (sticky) no
  balanceador.
- Exclusão em massa não é oferecida. As operações destrutivas existentes (churn ou pausa de cliente,
  cancelamento de tarefa) exigem confirmação.
