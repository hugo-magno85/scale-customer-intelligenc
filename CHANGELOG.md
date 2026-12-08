# Changelog

Formato baseado em [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/); versionamento [SemVer](https://semver.org/lang/pt-BR/).

## [Não lançado]

### RH | Gestão de Pessoas — Etapa 3 (desempenho)

- Avaliação de desempenho por ciclos: autoavaliação e avaliação do gestor (nota, competência de destaque e a desenvolver, resumo). A pessoa vê a nota do gestor só com a avaliação concluída; ciclo encerrado não aceita mudanças.
- Matriz 9Box para a liderança (RH vê a empresa, gestor vê a equipe; ninguém vê a própria posição), com histórico de posições, sugestão por quadrante e aviso de que não decide sozinha.
- Gestão de metas: gestor define, a pessoa atualiza só o realizado; atingimento calculado e média por departamento.
- Ficha do colaborador com a seção Desempenho (última avaliação, metas e 9Box quando permitido).
- Base Nexora importa AVALIACOES, 9BOX e METAS, com os tratamentos documentados. Detalhes em `docs/rh/03-etapa3-desempenho.md`.

### Tarefas e Funil

- Tarefas em Kanban além da lista, com arrastar entre colunas, filtro "Só as minhas" e cronômetro por tarefa (um por pessoa, pausa automática ao concluir).
- Nova permissão `pipelines.manage`: só administrador e gestor criam funis e alteram etapas; o colaborador continua trabalhando os negócios.
- Cargos e Competências carrega o catálogo de competências só ao editar um cargo (antes era uma requisição por cargo).

### RH | Gestão de Pessoas — Etapa 2 (desenvolvimento)

- Perfil comportamental com questionário próprio de 24 afirmações, inspirado em DISC, com aviso de uso (não decide contratação, promoção ou desligamento). Só a pessoa responde; compartilhar com a cadeia de gestão é opcional e o RH autorizado (`hr.behavioral.read`) consulta com auditoria.
- Competências (técnicas e comportamentais) e matriz por cargo com nível esperado de 1 a 5.
- PDI com ações; cada ação pode virar uma tarefa no módulo Tarefas da pessoa (uma por ação, sem duplicar), com a situação sincronizada. A pessoa atualiza o andamento; o gestor ou o RH alteram o resto.
- Feedbacks com rascunho visível só ao autor e compartilhamento confirmado por ele. Compartilhado não muda nem some.
- Catálogo de treinamentos ligado às competências, com inscrições da equipe.
- Ficha do colaborador com perfil comportamental, competências esperadas, PDI, feedbacks e treinamentos.
- Base Nexora passa a importar DISC, PDI, feedbacks, treinamentos e a matriz de competências, com os tratamentos das inconsistências da planilha documentados em `docs/rh/01-demo-nexora.md`. Detalhes da etapa em `docs/rh/02-etapa2-desenvolvimento.md`.

### Empresa de demonstração Nexora (RH)

- Base sintética de RH (100 colaboradores, 8 departamentos, 33 cargos, 80 tarefas) e CLI `import-demo-rh`, com o script `infrastructure/scripts/demo-rh.sh` só para homologação. Detalhes em `docs/rh/01-demo-nexora.md`.
- Correção: o formulário de edição de colaborador agora só abre com as listas carregadas. Antes, salvar rápido podia apagar o departamento, o cargo ou o gestor.

### RH | Gestão de Pessoas — Etapa 1 (fundação)

- Diagnóstico de arquitetura e plano do módulo em `docs/rh/00-diagnostico-arquitetura.md`.
- Menu "RH | Gestão de Pessoas" com os 15 itens. Os itens das etapas seguintes aparecem marcados, sem dados de exemplo.
- Departamentos (com departamento superior) e cargos (nível, descrição e responsabilidades). São arquivados, não apagados.
- Colaboradores vinculados ao usuário que já existe na empresa, sem duplicar usuário. O banco impede vincular alguém de outra empresa ou o mesmo usuário em duas fichas.
- Hierarquia de gestores sem ciclos. Não é possível desligar quem ainda gere pessoas ativas.
- Ficha individual com histórico imutável de movimentações (departamento, cargo, gestor, situação, vínculo) e as tarefas do usuário vindas de `action_tasks`, sem cópia.
- Escopo de acesso: o RH vê todos, o gestor vê a si e à equipe direta e indireta, o colaborador vê só a própria ficha. Uma ficha fora do escopo responde 404.
- Dashboard RH no escopo de quem consulta: quadro, admissões, desligamentos, turnover de 12 meses, tempo médio de casa, distribuição por departamento, tempo de casa e tipo de contratação, e a qualidade do cadastro.
- Permissões `hr.access`, `hr.employees.read` e `hr.employees.manage`, concedidas aos papéis existentes pela migration 0016. Não podem ser dadas a chaves de serviço.
- Auditoria de toda alteração e de cada abertura da ficha de outra pessoa.

### Último contato e inatividade da carteira

- Último contato de cada cliente: o mais recente entre reuniões realizadas e contatos registrados na ficha (ligação, WhatsApp, e-mail, videochamada, visita, outro). Ficha do cliente com "Registrar contato", histórico e situação diante da meta.
- Premissa: todo cliente ativo precisa ser contatado. Quem nunca foi contatado conta como inativo desde o início da relação (ou do cadastro).
- Dashboard Executivo: seção "Contato com a carteira" com tempo médio sem contato, clientes acima da meta (indicador próprio, com % da carteira e MRR), nunca contatados, dentro da meta, evolução de 6 meses com a linha da meta, faixas de dias, lista dos mais atrasados e média por responsável. Respeita os filtros de carteira.
- Meta configurável por empresa (`contactGoalDays` nas configurações de saúde, padrão 30 dias).
- API: `GET /reports/inactivity`, `GET /customers/:id/last-contact`, `GET|POST /customers/:id/touchpoints`, `DELETE /customers/:id/touchpoints/:id`; `lastContactAt` no cliente. Banco: migration 0015 (`customer_touchpoints`, RLS por empresa).

### Conector do Claude (web e Desktop)

- O MCP Server vira servidor OAuth 2.1 (`MCP_LOGIN_PROVIDER=scale-ci`): descoberta (RFC 9728/8414), registro dinâmico, PKCE S256, refresh token rotativo e revogação. Funciona como "conector personalizado" no claude.ai, Claude Desktop e Claude Code.
- Login com e-mail e senha do SCI e escolha da empresa; a senha nunca é guardada e a sessão do SCI é encerrada logo após o login.
- Primeira conexão da empresa: um admin autoriza e o MCP cria a chave de serviço da empresa, guardada selada (AES-256-GCM). Chave revogada no SCI desliga o conector e invalida os tokens daquela empresa.
- Stack: serviço `mcp` (perfil compose `mcp`, ligado por `MCP_DOMAIN` + `MCP_AUTH_SECRET`), imagem `sci-mcp` no `release.yml`, bloco no Caddyfile e exemplo Nginx.

### Chaves de serviço por empresa

- Integrações → "Chaves de serviço (API e Claude)": admin cria uma credencial `sci_svc_...` com permissões escolhidas e validade (até 1 ano); a chave aparece uma vez e pode ser revogada a qualquer momento.
- A chave fixa a empresa e cada chamada informa o usuário que age (`x-acting-user-id`); vale a interseção das permissões da chave e do papel do usuário. Sem permissões administrativas; ações ficam na auditoria com o id da chave.
- Banco: migration 0014 (`service_keys`) com RLS por tenant; só o hash da chave é guardado.
- MCP Server: o perfil `scale-ci` passa a usar a chave de serviço (antes, token de sessão que expirava).

### MCP Server (integração com o Claude)

- Novo projeto independente `mcp-server/` (Node 22, TypeScript, SDK oficial MCP, Zod): conecta o sistema ao Claude por STDIO (Claude Desktop/Code) e Streamable HTTP (remoto).
  - 16 ferramentas: consulta (clientes, contatos, negócios, tarefas, indicadores, histórico), operações (criar/atualizar cliente, negócio e tarefa) e inteligência (performance comercial, churn, health score, relatórios).
  - Autenticação por token próprio (JWT HS256, com revogação) ou OAuth/JWKS; papéis e escopos por ferramenta; empresa sempre tirada do token, com bloqueio de respostas de outra empresa.
  - Confirmação em duas etapas para operações críticas, modo somente leitura, auditoria JSONL com mascaramento de segredos.
  - Adaptadores `generic` (contrato REST documentado) e `scale-ci` (endpoints existentes do Customer Intelligence, sem alterá-los). Sem API configurada, responde NOT_CONFIGURED; nada é simulado.
  - 52 testes, Dockerfile (não root), docker-compose, guia de publicação com HTTPS e workflow de CI próprio.

### Funil de negócios (kanban)

- Novo menu "Funil de Negócios": kanban com arrastar e soltar, adaptado do Scale OS.
  - Cada card é um negócio ligado a uma empresa da Carteira, com a saúde do cliente no card.
  - Vários funis por tenant; etapas com cor, ordem e tipo (em andamento, ganho, perdido). O status do negócio vem sempre do tipo da etapa.
  - Ficha do negócio: valor, previsão de fechamento, responsável, descrição, troca de etapa, arquivar, comentários do time e histórico (criação, mudanças de etapa e de campos).
  - Busca por negócio ou empresa; total em R$ por coluna; previsão vencida em destaque.
- Página do cliente mostra os negócios dele no funil.
- Banco: migration 0012 (`pipelines`, `pipeline_stages`, `deals`, `deal_events`) com RLS forçado; a etapa precisa ser do mesmo funil (chave composta) e o cliente do mesmo tenant.
- Permissões: leitura com `customers.read`, alterações com `customers.manage`.
- Funil do Bitrix24 nos cards: o funil da carteira aparece no kanban com as etapas e os negócios do CRM, atualizado pela importação e pelos eventos do webhook.
  - Card ligado ao cliente da empresa do negócio; valor (BRL), previsão, responsável e link "Abrir no Bitrix24".
  - Somente leitura na plataforma (etapa e dados mudam no Bitrix24); comentários do time continuam permitidos.
  - Banco: migration 0013 (origem do funil, da etapa e do negócio no CRM).
- Visual do funil igual ao dashboard (claro e vibrante): resumo no topo (em andamento, ganhos, clientes em risco), colunas com cor da etapa e total em R$, e cards em gradiente suave pela saúde do cliente (verde saudável, amarelo atenção, vermelho em risco).
- Cores das etapas alinhadas às da saúde do cliente: ganho e etapas de expansão/oportunidade em verde, atenção em amarelo, risco/cancelamento e perdido em vermelho, demais em azul (cor escolhida à mão em "Etapas" continua valendo). Card de cliente ainda sem análise acompanha a cor da etapa.
- Nota das calls no card: Customer Health 0–10 da última call analisada do cliente, barra, tendência em relação à call anterior e número de calls.
- Ficha do negócio no formato desenhado no Scale OS (painel largo): cabeçalho com empresa, etapa, valor, responsável e progresso no funil; à esquerda a saúde do cliente (nota, anterior, indicadores) e os dados do negócio; à direita as abas Visão geral, Tarefas (criar e concluir), Calls e playbooks, Riscos de churn, Oportunidades de expansão e Conversa e histórico.

### Perguntas guiadas na reunião

- Liga/desliga "Perguntas guiadas" no painel da extensão, por reunião. Desligado: nenhuma sugestão, mas sinais e checklist continuam.
- Lista "Perguntas da reunião" com flag ✓ nas perguntas sugeridas que foram feitas (marcadas pelo profissional ou detectadas na conversa) e ↷ nas puladas.
- Botão "Próxima pergunta" pula a sugestão sem contexto e traz outra, sem repetir. "Marcar como realizada" virou "✓ Fiz esta pergunta".
- API: `POST /v1/meetings/:id/intelligence/guided` (`{ enabled }`, auditado); o estado da inteligência ganha `guided` e `history`.

### Identidade visual da Academia Scale

- Sistema (menos o dashboard executivo) segue o manual de marca:
  - fundo papel, tinta preta, linhas finas;
  - botões pretos e cards sem sombra com raio de 4px;
  - títulos em Inter Tight;
  - badges de status sólidos (Saudável verde, Atenção azul, Risco laranja);
  - gradiente azul→verde da logo só no wordmark, no menu ativo e na palavra de destaque do login.
- Extensão Scale Assistant com os temas Papel e Noite.
- O dashboard executivo mantém o visual claro e vibrante aprovado.

### Carteira do funil (Bitrix24)

- Importa as empresas dos negócios de um funil escolhido como clientes:
  - sem receita;
  - responsável definido pelo e-mail do usuário no Bitrix24;
  - sem duplicar clientes já cadastrados.
- Reuniões de clientes importados já nascem vinculadas ao negócio principal, e a análise vai para o card.
- Webhook de saída do Bitrix24 mantém a carteira atualizada (negócio criado, alterado ou movido de funil), com
  conferência do token de aplicação.
- A página do cliente mostra a empresa, o negócio e a etapa no CRM.

### Novo visual do dashboard e "Tarefas"

- Dashboard redesenhado no Claude Design e aplicado com dados reais:
  - visual claro e vibrante, mais compacto (menos rolagem);
  - Customer Health compacto e cards com fundo em gradiente pela cor do indicador;
  - faixa de Execução: reuniões e tarefas;
  - Top 5 em risco, Top 5 oportunidades e fatores de risco;
  - análises detalhadas em "Análise completa", que abre por clique.
- Período em atalhos rápidos e demais filtros num painel com contador.
- Gráfico de evolução com escala ajustada aos dados.
- "Planos de ação" passa a se chamar "Tarefas" em todo o sistema.

### Marca própria da inteligência

- Nenhuma tela, mensagem ou resposta da API mostra os fornecedores de IA ao cliente.
  - O modelo fica só no banco, para auditoria interna.
  - Os avisos antigos foram reescritos (migration 0009).
- Bitrix24 homologado com conta real e marcado como disponível.

### Pipedrive (disponível — homologado com conta real)

- Cliente por token de API pessoal:
  - validação com conferência da empresa;
  - consulta de negócio, organização, pessoa e lead;
  - envio da análise como nota, atividades do plano e campos do negócio.
- Cadastro na tela de Integrações com validação do formato do token.

### Bitrix24 (disponível — homologado com conta real)

- Envio da análise ao card após a reunião:
  - comentário com o resumo;
  - tarefas do plano de ação;
  - campos de Customer Health, risco e data da análise, criados automaticamente.
- Envio automático configurável por conexão, status na reunião e reenvio sem duplicar (migration 0008).

- Cliente REST por webhook de entrada:
  - validação da conexão;
  - consulta de negócio, empresa, contato e lead, com responsável;
  - comentário na timeline e tarefa vinculada (só com aprovação);
  - limites e erros conforme a documentação oficial.
- A URL do webhook é validada no cadastro (https, domínio `*.bitrix24.*` e mesmo portal); a credencial fica cifrada.
- Novo status "Em homologação" na tela de Integrações; formulário específico para o webhook do Bitrix24.

### BI Executivo

- Novo dashboard executivo (`/app/dashboard`, `GET /v1/reports/bi`):
  - velocímetro de Customer Health (0–10) com as faixas do tenant e comparativo com o mês anterior e o ano anterior;
  - 10 KPIs com variação, sparkline e tooltip de origem;
  - gráficos de evolução com período de comparação e linha de tendência;
  - distribuição da carteira, movimentação de risco, inteligência de churn (fatores, receita em risco e recuperada, clientes prioritários), inteligência de expansão, desempenho dos planos e média dos indicadores.
- Atalhos de período (mês atual e anterior, mesmo mês do ano anterior, ano atual e anterior, 30/90 dias, 12 meses, personalizado), comparação com o período anterior ou o ano anterior, e "Limpar filtros".
- Drill-down dos KPIs e da distribuição até a ficha do cliente.
- Integridade: valores "ao fim do período" reconstruídos dos snapshots; nada estimado; "histórico insuficiente" quando não há base para comparar. Ver [docs/bi-executivo.md](docs/bi-executivo.md).
- Configuração opcional da faixa "excelente" do velocímetro.
- Extensão: botão "Nova reunião" no topo do painel; autorização do microfone pelo painel; captura liberada pelo clique no ícone; correção da captura presa à aba.
- Análise: notas de indicador só com fala do cliente como evidência.

### Etapa 7 — CRM Integration Hub (fundação)

- Pacote `@sci/crm-hub`: contrato universal, leitura de URL/ID por CRM (Bitrix24, Pipedrive, RD Station CRM, Zoho CRM), cliente HTTP resiliente (retry, Retry-After, rate limit) e idempotência.
- Conexões por tenant com credencial cifrada; tela de Integrações.
- Vínculo manual da reunião ao Deal/Card por URL ou ID, com histórico e permissão para alterar, na web e na extensão.
- Nenhum CRM marcado como disponível até homologação com conta real.
- Correção: o WebSocket de áudio só anuncia “pronto” depois de registrar os handlers (áudio inicial não é mais perdido).
- Correção: variáveis de Deepgram, DeepSeek, Jev e do cofre de credenciais incluídas no Compose da API e do worker.

### Etapa 6 — Dashboard e relatórios

- Visão geral filtrável (período, responsável, segmento, playbook, Customer Health, risco) com séries semanais, principais fatores de risco, médias dos indicadores e lista de clientes que compõem os números (drill-down).
- Dashboard executivo com filtros em uma linha, gráficos com tooltip e links para o detalhe; layout validado em celular.
- Exportações CSV (carteira, reuniões, indicadores, Churn Radar, oportunidades, planos de ação) em formato pt-BR (BOM, “;”, vírgula decimal), proteção contra injeção de fórmulas e registro em auditoria.

### Etapa 5 — Customer Intelligence

- Análise pós-reunião versionada (automática ao encerrar): resumo, diagnóstico, objetivos, perguntas feitas e não respondidas, necessidades, feedbacks, recomendações, 8 indicadores com evidência e confiança.
- Evidências sempre citadas do banco; conferência independente pelo Jev; análise básica explícita sem DeepSeek.
- Customer Health explicável com pesos por tenant, suavização por histórico e travas por sinais de churn.
- Churn Radar com recorrência entre reuniões, severidade prudente e receita em risco somente com receita informada.
- Oportunidades de expansão sem valores inventados (sem duplicar entre reuniões); planos de ação com responsável, prazo, prioridade e status derivado “Atrasado”.
- Telas de Health, Churn Radar, Expansão, Planos de Ação, análise na reunião, saúde no perfil do cliente e dashboard com dados reais.
- Correções no motor em tempo real: análise de todas as falas novas entre ciclos e prioridade pela gravidade do sinal (intenção de cancelamento troca a sugestão na hora).

### Etapa 4 — Inteligência em tempo real

- Motor de decisão (Camada 5): banco de candidatas (playbook + skill), checklist de cobertura, sinais de risco/oportunidade com evidência, ranking explicável, adaptação da pergunta pelo DeepSeek com fallback.
- Jev para sinais, cobertura e detecção da pergunta feita; heurística pt-BR em modo degradado, sinalizado na interface.
- Prudência: sem expansão com risco aberto, perguntas reativas só com sinal, sem repetição, intervalo mínimo entre trocas.
- Modo Preparação (primeira pergunta, checklist, pontos a investigar) e Modo Copiloto via WebSocket.
- Ações: realizada (com aprofundamento em cadeia), ignorar, outra pergunta, observação, consultar playbook, itens não investigados.
- Persistência e restauração do estado (`intelligence_suggestions`, `meeting_live_signals`, `meeting_notes`, `meetings.checklist`).
- Painel “Inteligência em tempo real” na extensão.

### Etapa 3 — Scale Assistant e transcrição

- Reuniões com cliente opcional (vínculo posterior), versão de playbook publicada e versão da skill registradas; participantes.
- Consentimento obrigatório (LGPD) antes de qualquer captura, com método registrado e auditado.
- Ticket de uso único (60 s) para o WebSocket de áudio; validação de quadros e limite de taxa.
- Relay para o Deepgram (multicanal, pt-BR, `mip_opt_out`), só segmentos finais são gravados; áudio não é armazenado.
- Extensão MV3: adaptadores Meet/Zoom/Teams, captura da aba + microfone em documento offscreen, painel lateral com preparação, consentimento e transcrição ao vivo; aviso para apps desktop.
- Conexão da extensão pela web via `externally_connectable` com allowlist de IDs.
- Web: módulo Assistente de Calls (lista e detalhe com transcrição) e linha do tempo do cliente.

### Etapa 2 — Skill de CS e Playbook Intelligence

- `@sci/cs-skill` v1.0.0: princípios, 8 indicadores com rubricas, 10 sinais de churn, 8 oportunidades, 12 tipos de pergunta, biblioteca de perguntas com aprofundamento, objetivos por tipo de reunião e regras de prudência; versionada com hash de conteúdo.
- Configuração da skill por tenant (tipos de pergunta, tom, cadência, prioridades, orientações).
- Extração de texto de PDF, DOCX, PPTX (com notas), XLSX, TXT e Markdown, com verificação de tipo pelo conteúdo e proteção contra zip bomb.
- Cliente DeepSeek (JSON mode, retry, correção guiada por validação) e cliente Jev/TypeSafe (`@typesafe-ai/sdk`) atrás de interfaces.
- Interpretação de playbooks em partes, normalização para contrato tipado, classificação do documento pelo Jev.
- Playbooks múltiplos por jornada, tipo de reunião, segmento e operação; versionamento, revisão, edição, aprovação, publicação, arquivamento, desativação e clone; versões aprovadas imutáveis no banco.
- Fila `sci.playbooks` (BullMQ) processada pelo worker; processamento inline em desenvolvimento.
- Telas: lista de playbooks, versões, editor estruturado com fluxo de aprovação e configuração da skill.

### Etapa 1 — Fundação

- Monorepo pnpm + Turborepo com TypeScript estrito.
- PostgreSQL 16 com Row Level Security **forçado**; papel `sci_app` sem BYPASSRLS; contexto por transação.
- Chaves estrangeiras compostas impedindo vínculos entre tenants.
- Autenticação por sessão (cookie httpOnly) e token revogável para a extensão; Argon2id; proteção CSRF por origem; rate limit de login.
- Multi-tenancy com superadmin (Academia Scale), papéis padrão (Administrador, Gestor, Customer Success, Analista) e permissões configuráveis por tenant.
- Trilha de auditoria imutável (somente inserção).
- Carteira de clientes e contatos; dashboard com indicadores apenas de dados reais.
- Criptografia de credenciais AES-256-GCM com rotação de chave.
- Worker BullMQ com job de retenção de sessões.
- Docker (API, worker, web), Compose para dev/homologação/produção, Caddy ou Nginx existente.
- Scripts de backup, restauração, deploy com aprovação para produção e rollback.
- GitHub Actions: lint, tipos, build, validação de migrations, testes, auditoria de dependências, gitleaks, CodeQL, publicação de imagens.
