# Integrações

| Serviço                                       | Papel                                                                                      | Etapa | Situação                                                                                                                |
| --------------------------------------------- | ------------------------------------------------------------------------------------------ | ----- | ----------------------------------------------------------------------------------------------------------------------- |
| DeepSeek                                      | Interpretação de playbooks, raciocínio, redação de perguntas e análises                    | 2     | Cliente a implementar; requer `DEEPSEEK_API_KEY`                                                                        |
| TypeSafe Jev (`@typesafe-ai/sdk`)             | Decisões tipadas: classificação de sinais, cobertura de checklist, prioridade, verificação | 2     | SDK avaliado (v0.7.0: perguntas `noul`, `choice`, `score` com probabilidades); requer `TYPESAFE_API_KEY` (early access) |
| Deepgram                                      | Transcrição em streaming pt-BR, multicanal                                                 | 3     | Requer `DEEPGRAM_API_KEY`                                                                                               |
| Bitrix24, Pipedrive, RD Station CRM, Zoho CRM | Contexto do cliente e publicação de resultados                                             | 7     | Por último, conforme definido                                                                                           |

Regra: uma integração só é considerada funcional após autenticação, consulta real, validação,
tratamento de erros e testes. Nenhuma chave de provedor é exposta à extensão ou ao navegador.

## CRM Integration Hub — fundação (implementada)

- `packages/crm-hub`: contrato `CrmClient` (validar conexão, consultar registro, publicar nota, criar tarefa),
  leitura de URL/ID por CRM, cliente HTTP com timeout, retry exponencial, `Retry-After`, limitador por conexão e chave de idempotência.
- Conexões por tenant (várias contas por CRM) com credencial **cifrada** (AES-256-GCM, AAD = tenant), nunca devolvida pela API nem registrada em log.
- **Vínculo manual** da reunião (web e extensão): selecionar CRM → URL ou ID → consultar → conferir → confirmar.
  Um vínculo ativo por reunião; troca exige `crm.link.change` e fica no histórico (quem, quando, origem manual/automática).
- `integration_syncs`: base para publicação idempotente com aprovação.

### Ainda não implementado (depende de contas e documentação oficial)

Nenhum CRM tem cliente de API registrado: todos aparecem como “Aguardando homologação”. Os padrões de URL
(`URL_PATTERNS_VERIFIED`) também precisam ser confirmados com contas reais. Até lá, o vínculo fica
“Aguardando validação no CRM” — sem dados inventados.

## Bitrix24 — webhook de entrada (disponível)

Homologado com conta real em 27/11/2026: webhook, vínculo, comentário, tarefas e campos do negócio.

Implementado em `packages/crm-hub/src/bitrix24.ts`, com base na documentação oficial da REST API
([bitrix24/b24restdocs](https://github.com/bitrix24/b24restdocs)).

- **Autenticação**: webhook de entrada de um portal Bitrix24 em nuvem.
  - Formato: `https://PORTAL.bitrix24.<tld>/rest/<id_usuario>/<código>/`.
  - A URL é validada antes de gravar e antes de cada uso: precisa ser https, de um domínio `*.bitrix24.*` e do mesmo portal da conexão. Isso impede que a API seja usada para chamar outros endereços.
  - Fica guardada cifrada e nunca é devolvida nem registrada em log.
- **Validação**: método `scope`; exige a permissão `crm`.
- **Consulta** (vínculo manual da reunião):
  - `crm.deal.get`, `crm.company.get`, `crm.contact.get` e `crm.lead.get`;
  - `user.get` traz o nome do responsável. Sem a permissão `user`, mostra só o ID.
- **Escrita**: `crm.timeline.comment.add` (comentário no card) e `tasks.task.add` (tarefa vinculada via `UF_CRM_TASK`).
  Só é usada pelo fluxo de publicação com aprovação; nada é gravado no CRM automaticamente.
- **Limites**: até 2 requisições por segundo por portal, no balde de 50 do plano padrão. Em `QUERY_LIMIT_EXCEEDED` ou 5xx, espera e repete, respeitando `Retry-After`. Em `OPERATION_TIME_LIMIT` (bloqueio de 5 minutos), não repete.
- **Erros** traduzidos:
  - webhook inválido ou desativado;
  - falta de permissão no webhook;
  - REST fora do plano;
  - registro não encontrado;
  - usuário sem acesso ao registro.
- **Ainda não suportado**: Bitrix24 instalado no próprio servidor (on-premise) e OAuth/Marketplace.

Status no produto: **Disponível** (lista `HOMOLOGATED` em `providers.ts` e `URL_PATTERNS_VERIFIED` em `references.ts`).

### Envio da análise ao card (Bitrix24)

Ao concluir a análise de uma reunião com registro vinculado, o worker envia ao Bitrix24 (`packages/jobs/src/crm-publisher.ts`):

1. **Comentário na timeline** (`crm.timeline.comment.add`):
   - resumo e diagnóstico;
   - Customer Health (0–10);
   - riscos com a evidência;
   - oportunidades e próximos passos;
   - link para a análise completa.
2. **Tarefas** (`tasks.task.add`): uma por ação **interna** do plano. As ações atribuídas ao cliente ficam de fora. Cada tarefa é vinculada ao negócio por `UF_CRM_TASK`, com prazo, e o responsável é o dono do negócio.
3. **Campos do negócio** (`crm.deal.update`), criados uma única vez com `crm.deal.userfield.add` se não existirem:
   - `UF_CRM_SCI_HEALTH`: Customer Health de 0 a 10;
   - `UF_CRM_SCI_RISK`: maior risco da reunião;
   - `UF_CRM_SCI_LAST_ANALYSIS`: data da análise.

   Criar campos exige a permissão do CRM "Permitir modificar configurações". Sem ela, o envio segue sem os campos e mostra um aviso.

**Controles**

- Por conexão, em Integrações:
  - "Enviar automaticamente ao card após a análise" (desligado por padrão);
  - escolha de quais partes enviar.
- Cada análise × registro gera um `integration_syncs`:
  - em nova tentativa, o comentário e as tarefas já criados não se repetem;
  - uma análise já enviada não é reenviada;
  - uma nova versão da análise (reanálise) gera um novo envio.
- Na reunião (Calls → reunião → Vincular registro do CRM) aparecem o status, o que foi gravado e os avisos, com o botão "Enviar análise ao CRM" ou "Reenviar o que falhou".
- O worker precisa de `SCI_ENCRYPTION_KEYS` (a mesma chave da API) e de `PUBLIC_APP_URL`. As duas já estão no `stack.yml`.

### Carteira do funil (Bitrix24)

Importa a base de clientes de um funil específico e mantém a carteira atualizada.

- **Escolha do funil**: Integrações → conexão Bitrix24 → "Escolher funil" (lista real via
  `crm.category.list`, `entityTypeId: 2`).
- **Importação** ("Sincronizar agora", em segundo plano): `crm.deal.list` filtrado por `CATEGORY_ID`,
  do mais recente para o mais antigo, em páginas de 50 (limite de 5.000 negócios por execução).
  - Cada **empresa** dos negócios vira um cliente. Negócios sem empresa são ignorados e contados.
  - O negócio mais recente da empresa é o **negócio principal**.
  - **Receita não é importada.**
  - Responsável: o `ASSIGNED_BY_ID` do negócio é buscado em `user.get`. Se o e-mail for de um membro ativo
    do tenant, ele vira o responsável. Se não for, o cliente fica sem responsável e o nome aparece no aviso.
  - Cliente já cadastrado à mão com o mesmo nome é reaproveitado (não duplica). Repetir a importação
    atualiza nome, responsável e negócio principal.
  - Nada é escrito no Bitrix24.
- **Vínculo automático da reunião**: ao criar a reunião (ou trocar o cliente dela) com um cliente importado,
  ela já nasce vinculada ao negócio principal (origem automática). A análise vai para esse card.
  Vínculo manual nunca é substituído.
- **Centro de comando**: a página do cliente mostra a empresa, o negócio, a etapa e o responsável no CRM,
  com links para o Bitrix24.
- **Atualização automática (webhook de saída)**:
  1. Em Integrações, clique em "Gerar endereço". O endereço aparece uma única vez; a plataforma guarda só
     o hash da chave.
  2. No Bitrix24, crie o webhook de saída com esse endereço e os eventos `ONCRMDEALADD`,
     `ONCRMDEALUPDATE` e `ONCRMDEALMOVETOCATEGORY`.
  3. Cole o "Token de aplicação" do Bitrix24 em Integrações. Ele é guardado cifrado.
  - Cada evento é conferido pelo `auth[application_token]` e pelo portal (`auth[domain]`). Sem o token
    cadastrado, o evento é recusado.
  - O evento traz só o ID do negócio. A plataforma consulta o negócio pelo webhook de entrada e atualiza
    o cliente apenas se o negócio estiver no funil escolhido.
- **Funil de Negócios (kanban) espelhado**: a cada importação e a cada evento, o funil escolhido aparece
  no menu "Funil de Negócios" com as mesmas etapas do Bitrix24 (`crm.status.list`, `ENTITY_ID`
  `DEAL_STAGE` ou `DEAL_STAGE_<id>`; ganho/perdido pela semântica `S`/`F` da etapa).
  - Cada negócio com empresa vira um card ligado ao cliente daquela empresa, com título, etapa, valor
    (`OPPORTUNITY`, só quando a moeda é BRL), previsão (`CLOSEDATE`), responsável e link para o Bitrix24.
  - O CRM é a fonte: na plataforma não dá para mover, editar, arquivar nem criar cards nesse funil
    (a API responde 409). Comentários do time são permitidos e ficam só na plataforma.
  - Negócio que muda de etapa no Bitrix24 move o card (com registro no histórico); negócio que sai do funil
    ou some do CRM sai do quadro. Trocar o funil da carteira arquiva o espelho anterior.
  - Nada é escrito no Bitrix24.
- Tabelas: `crm_customer_refs` (cliente ↔ empresa e negócio principal, RLS forçado) e `crm_event_hooks`
  (RLS habilitado, resolvido pela função `app.resolve_crm_event_hook`, SECURITY DEFINER).

## Pipedrive — token de API (disponível)

Homologado com conta real em 27/11/2026: conexão, vínculo por URL, nota, atividade e campos do negócio.
Na tela de negócio do Pipedrive, os campos "(Scale)" precisam ser adicionados uma vez à seção Detalhes (Reordenar campos ▾).

Implementado em `packages/crm-hub/src/pipedrive.ts` a partir do cliente oficial
([pipedrive/client-nodejs](https://github.com/pipedrive/client-nodejs)), que é gerado da especificação OpenAPI.

- **Autenticação**: token de API pessoal no cabeçalho `x-api-token`.
  - O host é fixo (`api.pipedrive.com`), então o token nunca vai para outro endereço.
  - A conta é o subdomínio da empresa. `GET /v1/users/me` confere se `company_domain` é o mesmo da conexão.
- **Consulta**:
  - `GET /api/v2/deals/{id}`, `/organizations/{id}` e `/persons/{id}`;
  - `GET /v1/leads/{id}`, com ID em formato UUID;
  - `GET /v1/users/{id}` para o responsável.
- **Envio**:
  - nota: `POST /v1/notes`, em HTML escapado;
  - atividades do tipo `task`: `POST /api/v2/activities`, uma por ação interna, com prazo e dono;
  - campos do negócio: `GET/POST /api/v2/dealFields` para achar ou criar os campos pelo nome, e `PATCH /api/v2/deals/{id}` com `custom_fields`.

  Criar campos exige que o usuário do token seja administrador. Sem isso, a nota e as atividades seguem normalmente e a reunião mostra um aviso.

- **Erros e limites**:
  - 401 (token), 403 (permissão), 404 (registro) e 402 (plano) viram mensagens claras;
  - em 429 ou 5xx, espera e repete, respeitando `Retry-After`.

## Chaves de serviço (API e Claude) — disponível

Credencial de longa duração para sistemas que conectam à plataforma em nome de uma empresa, por
exemplo o servidor MCP do Claude (`mcp-server/`).

- **Criação:** Integrações → Chaves de serviço → Nova chave.
  - Só pela sessão do navegador e só por quem tem `integrations.manage`.
  - A validade vai de 1 a 365 dias.
  - A chave (`sci_svc_...`) é exibida uma única vez. O banco guarda apenas o hash (SHA-256) e um
    prefixo para identificação.
- **Uso:** `Authorization: Bearer sci_svc_...` + `x-acting-user-id: <e-mail ou id de um membro ativo>`.
  O `x-tenant-id` é opcional; se vier, precisa ser o tenant da chave.
- **Permissões efetivas:** a interseção entre as permissões da chave e as do papel do usuário que age.
  A chave nunca recebe permissões administrativas (`users.manage`, `roles.manage`,
  `tenant.settings.manage`, `integrations.manage`) nem permissões que o próprio criador não tem.
- **Restrições:** a chave não cria nem revoga chaves, não emite token da extensão e não faz logout.
  Em `/auth/me`, mostra apenas o tenant da chave.
- **Rastreabilidade:** as alterações feitas via chave entram na auditoria com `viaServiceKeyId`. O
  último uso é registrado, no máximo uma vez por minuto.
- **Revogação:** imediata. Uma chave revogada não pode ser reativada (trigger no banco), e chave e
  tenant são imutáveis.
- **Banco:** migration 0014 (`service_keys`), com RLS por tenant. A chave é resolvida pela função
  `app.auth_service_key` (SECURITY DEFINER). O usuário que age é conferido no contexto do tenant da
  chave.

### Conector do Claude (login com a conta do SCI)

Com o MCP publicado no stack (`MCP_DOMAIN`, veja `docs/deployment.md`), qualquer usuário conecta o
Claude web ou Desktop entrando com e-mail e senha do SCI. Na primeira conexão da empresa, um admin
autoriza e o MCP cria sozinho a chave "Claude (conector MCP)" (validade de 1 ano, permissões de
clientes, funil, tarefas, relatórios e análises que o admin tiver). Depois disso, cada pessoa age com
as próprias permissões. Revogar a chave desliga o conector daquela empresa na hora.
