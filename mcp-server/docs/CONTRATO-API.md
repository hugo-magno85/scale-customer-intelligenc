# Contrato da API do sistema

O MCP Server **não acessa banco de dados**. Ele conversa com o sistema apenas por esta API REST.
Este documento define:

- A. o contrato do perfil `generic`, que o sistema precisa implementar;
- B. como o perfil `scale-ci` usa a API que já existe no Scale Customer Intelligence;
- C. o que ainda falta do lado do sistema.

## Regras gerais (todas as chamadas)

| Cabeçalho enviado pelo MCP               | Significado                                                                                                    |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `Authorization: Bearer <SYSTEM_API_KEY>` | Credencial **de serviço** do MCP (fica só no servidor do MCP)                                                  |
| `x-tenant-id: <empresa>`                 | Empresa do usuário, tirada do token validado. O nome do cabeçalho é configurável em `SYSTEM_API_TENANT_HEADER` |
| `x-acting-user-id: <usuário>`            | Usuário que pediu a ação, para a auditoria do sistema e as permissões por usuário                              |
| `x-request-id: <uuid>`                   | Correlação com a auditoria do MCP                                                                              |

O sistema **deve**:

1. Restringir toda leitura e escrita à empresa de `x-tenant-id`. Registro de outra empresa deve
   responder 404, nunca o dado.
2. Validar se a credencial de serviço pode agir naquela empresa e, idealmente, aplicar as permissões
   do usuário `x-acting-user-id`.
3. Responder JSON. Em erro, usar `{ "message": "texto seguro" }` com o status adequado:
   - `400`/`422`: dados inválidos;
   - `401`: credencial inválida;
   - `403`: sem permissão;
   - `404`: não encontrado;
   - `409`: conflito;
   - `429`: limite;
   - `5xx`: falha.
4. Opcionalmente, incluir `tenantId` nos registros. O MCP descarta qualquer resposta com `tenantId`
   diferente da empresa do usuário.

Comportamento do MCP:

- Timeout de `SYSTEM_API_TIMEOUT_MS`.
- Até `SYSTEM_API_RETRIES` repetições, **somente em GET**, para falha de rede, timeout, 429 ou 5xx.
- `POST`/`PATCH` nunca são repetidos, para não duplicar registros.
- Resposta fora do formato vira erro `UPSTREAM`, nunca dado parcial.

Convenções do contrato:

- Valores monetários são **inteiros em centavos** (`*Cents`).
- Datas usam ISO 8601 (`YYYY-MM-DD` ou data-hora).
- Listas paginadas seguem o formato `{ "items": [...], "total": number | null }`.

---

## A. Contrato do perfil `generic`

Cada operação pode ser remapeada (método e caminho) ou desativada (`null`) em
`SYSTEM_API_ENDPOINTS_FILE`. Veja `config/endpoints.example.json`. Uma operação desativada responde
`NOT_CONFIGURED` no Claude.

| Operação         | Padrão                        | Query / corpo                                                                                              | Resposta               |
| ---------------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------- | ---------------------- |
| customers.search | `GET /customers`              | `q`, `status`, `limit`, `offset`                                                                           | Página de **Customer** |
| customers.get    | `GET /customers/{id}`         | —                                                                                                          | **Customer**           |
| customers.create | `POST /customers`             | `{ name, segment?, mrrCents?, ownerUserId? }`                                                              | **Customer**           |
| customers.update | `PATCH /customers/{id}`       | `{ name?, segment?, mrrCents?, status?, ownerUserId? }`                                                    | **Customer**           |
| contacts.search  | `GET /contacts`               | `customerId`, `q`, `limit`                                                                                 | Página de **Contact**  |
| pipelines.list   | `GET /pipelines`              | —                                                                                                          | **Pipeline[]**         |
| deals.search     | `GET /deals`                  | `q`, `customerId`, `pipelineId`, `status`, `limit`                                                         | Página de **Deal**     |
| deals.get        | `GET /deals/{id}`             | —                                                                                                          | **Deal**               |
| deals.create     | `POST /deals`                 | `{ title, customerId, pipelineId, stageId, amountCents?, expectedCloseDate?, description?, ownerUserId? }` | **Deal**               |
| deals.update     | `PATCH /deals/{id}`           | `{ title?, stageId?, amountCents?, expectedCloseDate?, description?, ownerUserId? }`                       | **Deal**               |
| tasks.search     | `GET /tasks`                  | `customerId`, `status`, `limit`                                                                            | Página de **Task**     |
| tasks.create     | `POST /tasks`                 | `{ title, description?, customerId?, dueDate?, priority?, ownerUserId? }`                                  | **Task**               |
| tasks.update     | `PATCH /tasks/{id}`           | `{ title?, status?, dueDate?, priority?, ownerUserId? }`                                                   | **Task**               |
| indicators.get   | `GET /indicators`             | `from`, `to`                                                                                               | **Indicators**         |
| health.list      | `GET /health-scores`          | `customerId`, `limit`                                                                                      | **HealthScore[]**      |
| churn.list       | `GET /churn-signals`          | `customerId`, `includeResolved`                                                                            | **ChurnSignal[]**      |
| history.get      | `GET /customers/{id}/history` | `limit`                                                                                                    | **HistoryEvent[]**     |

### Esquemas

Nos esquemas abaixo, `?` indica um campo opcional. Um campo ausente vira `null` e campos extras são
ignorados.

```ts
Customer     { id, name, segment?, status?, ownerName?, mrrCents?, createdAt?, updatedAt?, tenantId? }
Contact      { id, customerId?, name, email?, phone?, jobTitle?, tenantId? }
Pipeline     { id, name, readOnly?=false, stages: { id, name, kind: "open"|"won"|"lost" }[], tenantId? }
Deal         { id, title, customerId?, customerName?, pipelineId?, pipelineName?, stageId?, stageName?,
               status: "open"|"won"|"lost", amountCents?, ownerName?, expectedCloseDate?, createdAt?,
               closedAt?, stageChangedAt?, customerHealth?: "healthy"|"attention"|"high_risk", tenantId? }
Task         { id, title, description?, customerId?, customerName?, ownerName?, status, priority?,
               dueDate?, createdAt?, completedAt?, tenantId? }
Indicators   { periodFrom?, periodTo?, items: { key, label, value?, unit?: "count"|"cents"|"score_0_100"|"ratio"|"other",
               previous?, source? }[] }
HealthScore  { customerId, customerName?, score? (0–100), classification?, trend?, lastInteractionAt?,
               openRisks?, mrrCents?, factors?: { indicator, score }[], tenantId? }
ChurnSignal  { id, customerId, customerName?, factor, severity: "low"|"medium"|"high"|"critical", status,
               recommendation?, revenueAtRiskCents?, lastSeenAt?, tenantId? }
HistoryEvent { at, type, title, details?, sourceId? }
```

Status usados pelas ferramentas:

- cliente: `active`, `churned`, `paused`;
- tarefa: `pending`, `in_progress`, `done`, `cancelled`;
- prioridade: `high`, `medium`, `low`.

---

## B. Perfil `scale-ci` (Scale Customer Intelligence)

Este perfil usa **apenas endpoints que já existem** na API do Scale Customer Intelligence
(`https://api-ci.academiascale.com.br`), sem nenhuma alteração nela. O isolamento é feito pelo RLS do
PostgreSQL a partir do `x-tenant-id` e das permissões do usuário dono da credencial.

| Ferramenta                        | Endpoints usados                                                                  | Permissão exigida no SCI                                        |
| --------------------------------- | --------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| buscar_clientes                   | `GET /customers?q&limit&offset`                                                   | customers.read                                                  |
| buscar_contatos                   | `GET /customers/:id/contacts` (exige `cliente_id`)                                | customers.read                                                  |
| buscar_negocios                   | `GET /pipelines`, `GET /pipelines/:id/board?q` ou `GET /customers/:id/deals`      | customers.read                                                  |
| buscar_tarefas                    | `GET /tasks?customerId&status`                                                    | action_plans.read                                               |
| consultar_indicadores             | `GET /reports/bi?from&to`                                                         | reports.read                                                    |
| consultar_historico               | `GET /meetings?customerId`, `GET /customers/:id/health`, deals e tasks do cliente | meetings.read, analyses.read, … (fonte sem permissão é omitida) |
| criar_cliente / atualizar_cliente | `POST /customers`, `PATCH /customers/:id`                                         | customers.manage                                                |
| criar_negocio / atualizar_negocio | `POST /deals`, `PATCH /deals/:id`, `POST /deals/:id/move`                         | customers.manage                                                |
| criar_tarefa / atualizar_tarefa   | `POST /tasks`, `PATCH /tasks/:id`                                                 | action_plans.manage                                             |
| consultar_health_score            | `GET /health/customers` ou `GET /customers/:id/health`                            | analyses.read                                                   |
| analisar_churn                    | `GET /health/customers`, `GET /churn-signals`                                     | analyses.read                                                   |
| analisar_performance_comercial    | funis e board                                                                     | customers.read                                                  |
| gerar_relatorio                   | combinação dos anteriores                                                         | conforme o tipo                                                 |

Limitações conhecidas do perfil `scale-ci`, que viram erros explicativos e nunca são simuladas:

- `buscar_contatos` exige `cliente_id`, porque não há busca global de contatos.
- `atualizar_tarefa` não altera a descrição nem o cliente.
- Funis espelhados do CRM (`readOnly`) não aceitam escrita.

## C. Credencial do Scale Customer Intelligence e o que ainda falta

### Chave de serviço (disponível)

O SCI tem **chaves de serviço por empresa**. Para criar uma:

1. Entre como administrador da empresa no SCI.
2. Abra **Integrações → Chaves de serviço (API e Claude) → Nova chave**.
3. Escolha as permissões e a validade (30 dias a 1 ano). A chave (`sci_svc_...`) aparece **uma única
   vez**.
4. Guarde a chave em `SYSTEM_API_KEY` no servidor do MCP.

Como a chave funciona:

- **Empresa fixa:** a chave fixa o tenant. Um `x-tenant-id` diferente recebe 403. No MCP, o
  `tenant_id` do token precisa ser o UUID da empresa no SCI.
- **Usuário que age:** toda chamada precisa de `x-acting-user-id`, com o e-mail ou o id de um **membro
  ativo** da empresa. O MCP envia o `sub` do token do usuário. Por isso emita os tokens do MCP com
  `--user <e-mail da pessoa no SCI>`.
- **Permissões efetivas:** valem as permissões da chave **e** do papel da pessoa, as duas ao mesmo
  tempo. Por exemplo, um analista não altera clientes mesmo que a chave permita.
- **Limites da chave:**
  - não carrega permissões administrativas (usuários, papéis, configurações e integrações);
  - não cria nem revoga chaves;
  - não emite token da extensão.
- **Auditoria:** a trilha de auditoria do SCI registra a pessoa e o `viaServiceKeyId`. O último uso
  da chave aparece na tela.
- **Revogação:** é imediata, na mesma tela. Também existe expiração automática.

Permissões sugeridas para o MCP:

- Ver clientes e funil, e alterar clientes e funil;
- Ver reuniões e Ver análises e saúde;
- Ver tarefas, e criar e alterar tarefas;
- Ver relatórios e BI.

Endpoints que ampliariam o MCP, **opcionais**:

- `GET /contacts?q=`: busca global de contatos.
- `GET /deals?status&from&to`: negócios fechados por período, para a performance comercial sem varrer
  os boards.
- `GET /customers/:id/timeline`: histórico unificado.

### Outro sistema (perfil `generic`)

Para usar o perfil `generic`, o sistema precisa:

1. Implementar os endpoints da seção A, ou mapeá-los via `SYSTEM_API_ENDPOINTS_FILE`.
2. Aceitar uma credencial de serviço e o cabeçalho de empresa.
3. Seguir as regras gerais acima.
