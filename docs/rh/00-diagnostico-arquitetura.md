# Módulo RH | Gestão de Pessoas — diagnóstico e arquitetura

Primeira entrega obrigatória do módulo. O módulo foi construído **dentro do Scale Customer Intelligence (SCI)**:
é onde já existem a IA (DeepSeek e JEV), o CRM (Bitrix24 e Pipedrive), as tarefas, a autenticação, os papéis e o
isolamento por empresa. O Scale OS (repositório separado) não tem DeepSeek, JEV nem Bitrix; levar o RH para lá
exigiria recriar essa infraestrutura, o que o próprio pedido proíbe.

## 1. Diagnóstico da arquitetura atual

| Camada    | O que existe                                                                | Onde                    |
| --------- | --------------------------------------------------------------------------- | ----------------------- |
| Monorepo  | pnpm + Turborepo, TypeScript estrito                                        | raiz                    |
| API       | Fastify 5 + `fastify-type-provider-zod`, OpenAPI em `/docs`, rotas em `/v1` | `apps/api`              |
| Web       | Next.js (App Router), sessão por cookie, `useApi` / `api()`                 | `apps/web`              |
| Worker    | BullMQ (filas de playbooks, análises, CRM)                                  | `apps/worker`           |
| Banco     | PostgreSQL 16, Drizzle + migrations SQL versionadas com checksum            | `packages/db`           |
| Contratos | Zod compartilhado entre API, web, worker e MCP                              | `packages/contracts`    |
| IA        | provedores atrás de interfaces (`ReasoningProvider`, `DecisionProvider`)    | `packages/intelligence` |
| CRM       | `@sci/crm-hub`: Bitrix24 (webhook) e Pipedrive (token)                      | `packages/crm-hub`      |
| MCP       | servidor MCP com OAuth (conector do Claude)                                 | `mcp-server`            |

Segurança já em vigor e reaproveitada pelo RH:

- **Isolamento entre empresas por RLS forçado** (`FORCE ROW LEVEL SECURITY`), com o papel `sci_app` sem
  `BYPASSRLS` e o tenant da transação em `app.current_tenant()`. Nenhuma consulta do RH depende só do `WHERE` da
  aplicação para separar empresas.
- **Permissões por papel** (`roles.permissions text[]`), com catálogo no código (`PERMISSIONS`). Permissão fora do
  catálogo é ignorada.
- **Auditoria transacional** (`audit()` grava na mesma transação da alteração).
- **Rótulos neutros de IA**: nenhum nome de fornecedor de IA aparece para o cliente (migration 0009).

## 2. Implementação DeepSeek

- `packages/intelligence/src/providers/deepseek.ts`: `DeepSeekProvider` implementa
  `ReasoningProvider.completeJson<T>({ system, user, schema, tier, maxTokens, temperature, signal })`.
- Saída sempre validada por um schema Zod. Se a resposta não valida, há uma nova tentativa com o erro de validação
  como retorno. Sem JSON válido, nada é gravado.
- Configuração só no backend, por variáveis de ambiente (`deepSeekConfigFromEnv()`: chave, URL base e modelos
  "fast" e "reasoning"). A chave nunca chega ao navegador nem à extensão.
- Instanciado em `apps/api/src/server.ts` (análise e tempo real) e `apps/worker/src/main.ts` (playbooks e análises).

**Reuso no RH (Etapa 5):** o Assistente "Scale AI | People Intelligence" chama o mesmo `ReasoningProvider`, com
schemas Zod próprios do RH. Não há nova infraestrutura de IA.

## 3. Implementação JEV

- `packages/intelligence/src/providers/jev.ts`: `jevFromEnv()` devolve um `JevDecisionProvider` (SDK TypeSafe,
  `systemOne`) para **decisões tipadas**: escolha entre opções fechadas, nota e probabilidades.
- Hoje classifica documentos de playbook e apoia decisões da análise pós-reunião.

**Reuso no RH:** classificar a intenção da pergunta feita ao assistente (consulta, sugestão de PDI, rascunho de
feedback, análise de clima) e roteá-la para a consulta permitida. A JEV escolhe o caminho; o DeepSeek redige.
Nenhuma das duas inventa nota, avaliação ou registro.

## 4. Módulos de CRM e tarefas reutilizáveis

| Recurso             | Tabela / módulo                                                        | Uso no RH                                                                                                                |
| ------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Tarefas             | `action_tasks` (`owner_user_id`, status, prioridade, prazo, conclusão) | A ficha mostra as tarefas do usuário vinculado. As ações do PDI (Etapa 2) **viram `action_tasks`**, sem tabela paralela. |
| Planos              | `action_plans`                                                         | Agrupador das tarefas que vierem de um PDI.                                                                              |
| Clientes e contatos | `customers`, `customer_touchpoints`, `meetings`                        | Contexto de carteira e atividade (Etapa 6), nunca lido isoladamente como produtividade.                                  |
| CRM                 | `@sci/crm-hub` (Bitrix24, Pipedrive)                                   | Etapa 6: atividades do CRM como contexto. O RH funciona sem Bitrix. Nenhuma IA nativa do Bitrix é presumida.             |
| Auditoria           | `audit_logs`                                                           | Trilha de acesso e alteração de dados de pessoas.                                                                        |

## 5. Usuários e empresas

- `tenants` (empresa), `users` (identidade global), `tenant_memberships` (usuário × empresa × papel × situação),
  `roles` (papéis de sistema `tenant_admin`, `manager`, `cs`, `analyst` e papéis próprios).
- **O colaborador não é um novo usuário.** `hr_employees.user_id` aponta para o usuário que já existe, por chave
  estrangeira composta `(tenant_id, user_id) → tenant_memberships`. Isso impede, no banco, vincular alguém de outra
  empresa. Há também um índice único por empresa, para não haver duas fichas para o mesmo usuário.
- Quem ainda não usa o sistema pode ter ficha sem vínculo e ser vinculado depois.

## 6. Arquitetura proposta do módulo RH

```
Web (Next)                 API /v1/hr/* (Fastify + Zod)               PostgreSQL (RLS forçado)
───────────                ─────────────────────────────               ────────────────────────
Menu "RH | Gestão     →    requirePermission(hr.*)              →      hr_departments
de Pessoas" (15 itens)     escopo: all | team | self (CTE              hr_positions
                           recursiva pela cadeia de gestores)          hr_employees ──► tenant_memberships
                           audit() em toda escrita e leitura           hr_employee_events
                           de ficha alheia                             action_tasks (reuso, só leitura)
                                  │
                                  ▼ (Etapa 5)
                           Scale AI | People Intelligence
                           JEV (intenção) → consulta com o MESMO escopo → DeepSeek (texto, schema Zod)
                           → proposta → confirmação humana → gravação
```

Permissões novas no catálogo:

| Permissão             | Significado                                                          | Padrão                     |
| --------------------- | -------------------------------------------------------------------- | -------------------------- |
| `hr.access`           | Entrar no módulo; ver a própria ficha e a equipe (direta e indireta) | todos os papéis de sistema |
| `hr.employees.read`   | Ver todos os colaboradores da empresa                                | administrador              |
| `hr.employees.manage` | Cadastrar e alterar colaboradores, departamentos e cargos            | administrador              |

A empresa pode criar um papel "RH" com as três permissões em Configurações. As permissões de RH **não podem** ir
para chaves de serviço (MCP/integrações): o escopo depende de quem é a pessoa, e uma chave não é uma pessoa.

Escopo de leitura, aplicado em todas as rotas, inclusive no dashboard:

- **RH** (`hr.employees.read`): todos da empresa.
- **Gestor**: a própria ficha e os subordinados diretos e indiretos (CTE recursiva, profundidade máxima de 25).
- **Colaborador**: só a própria ficha.
- Ficha fora do escopo responde **404**, sem revelar se existe.

## 7. Estruturas de dados

Etapa 1 (migration `0016_hr_foundation.sql`):

- `hr_departments`: nome único por empresa entre os ativos, departamento superior (sem ciclo) e arquivamento em
  vez de exclusão.
- `hr_positions`: cargo, nível, departamento, descrição e responsabilidades. É a base das competências da Etapa 2.
- `hr_employees`: vínculo ao usuário, dados de contato profissionais, departamento, cargo, gestor (sem ciclo),
  admissão, situação (ativo, afastado, desligado), tipo de contratação e modelo de trabalho. O banco garante que
  "desligado" exige data de desligamento e que ela não seja anterior à admissão.
- `hr_employee_events`: histórico **imutável** (só `INSERT`) de admissão, mudança de departamento, cargo, gestor,
  situação e vínculo, com autor e data efetiva.

Etapas seguintes, com o mesmo padrão (tenant_id + FKs compostas + RLS forçado):

- **Etapa 2:**
  - `hr_competencies` e `hr_position_competencies`.
  - `hr_behavioral_assessments`: questionário próprio inspirado no DISC, somente de desenvolvimento, com acesso
    restrito.
  - `hr_development_plans` e `hr_development_actions`, com cada ação gerando uma `action_task`.
  - `hr_feedbacks`, `hr_trainings` e `hr_training_enrollments`.
- **Etapa 3:** `hr_review_cycles`, `hr_reviews`, `hr_review_scores`, `hr_goals` e `hr_goal_checkins`. O 9Box é
  calculado a partir das avaliações registradas.
- **Etapa 4:** `hr_surveys`, `hr_survey_questions` e `hr_survey_responses`. As respostas não guardam
  `employee_id`, só o recorte agregado. Há um tamanho mínimo de grupo (padrão de 5) para exibir resultados.
- **Etapa 6:** `hr_settings` (retenção, escalas, grupo mínimo) e uma rotina de retenção e anonimização.

## 8. Fluxo entre IA, RH e CRM

1. A pessoa pergunta ao assistente (Etapa 5).
2. A **JEV** classifica a intenção numa lista fechada.
3. A API monta o contexto **só com dados que quem pergunta pode ver**: as mesmas funções de escopo das telas, sem
   atalho para a IA.
4. O **DeepSeek** responde em JSON validado por Zod, citando os registros usados. Sem registro, a resposta é
   "não há dados registrados", nunca uma estimativa.
5. Toda ação que grava algo (criar PDI, rascunho de feedback, tarefa) volta como **proposta**. Ela só é gravada
   depois da confirmação explícita, e é auditada. Feedback nunca é enviado automaticamente.
6. Do CRM entram só dados de contexto (atividades, tarefas), lidos pelo `crm-hub` já autorizado. Nada é escrito
   no CRM sem autorização.
7. Os dados de RH não são usados para treinar modelos externos. As chamadas aos provedores vão sem identificadores
   diretos sempre que possível.

## 9. Plano de implementação incremental

| Etapa | Entrega                                                                                                                                                                               | Situação     |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| 1     | Menu RH (15 itens), departamentos, cargos, colaboradores, vínculo ao usuário, escopo por papel e hierarquia, ficha individual com histórico e tarefas do SCI, Dashboard RH, auditoria | **entregue** |
| 2     | Perfil comportamental (próprio, não diagnóstico), competências por cargo, PDI com ações em `action_tasks`, feedbacks, treinamentos                                                    | próxima      |
| 3     | Ciclos de avaliação, avaliações com evidências, 9Box, metas, dashboard de performance                                                                                                 |              |
| 4     | Pesquisa de clima, pulse e eNPS anônimos com proteção contra reidentificação                                                                                                          |              |
| 5     | Scale AI \| People Intelligence (JEV + DeepSeek, mesmas permissões, confirmação humana)                                                                                               |              |
| 6     | People Analytics, produtividade em contexto, automações, atividades do Bitrix, retenção e exclusão LGPD                                                                               |              |

Cada etapa só é marcada como pronta com migração, API, testes de escopo e isolamento, telas e documentação.
