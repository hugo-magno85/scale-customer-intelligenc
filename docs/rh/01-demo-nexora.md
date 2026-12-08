# Empresa de demonstração — Nexora Tecnologia

Base **100% fictícia** para testar o módulo RH e apresentar a ferramenta a clientes. Ela foi convertida da planilha
`scale_os_base_demo_rh_nexora.xlsx` para `apps/api/src/demo/nexora-rh.data.ts`.

> Só pode ser carregada em homologação (ou no desenvolvimento local). O script e a CLI recusam produção.

## Criar ou recriar na homologação

```bash
cd /opt/academia-scale/scale-customer-intelligence/staging
./infrastructure/scripts/demo-rh.sh staging --admin-email SEU_EMAIL_DE_LOGIN
```

- `--admin-email` torna o seu usuário administrador da Nexora. Depois de entrar, troque para "Nexora Tecnologia
  (demonstração)" no seletor de empresa.
- `--reset` apaga o conteúdo da Nexora (RH, tarefas, vínculos e papéis) e importa de novo. Use antes de cada
  apresentação para voltar ao estado original.
- O script imprime **uma única vez** os logins das três pessoas da apresentação, com senhas geradas na hora. As
  senhas não ficam salvas em nenhum lugar; se perder, rode de novo com `--reset`.
- Os e-mails usam o domínio reservado `nexora-demo.example`, que nunca recebe mensagens. Os demais 97
  colaboradores têm usuário vinculado, mas senha aleatória desconhecida, ou seja, sem login.

| Pessoa                                  | Papel          | Para mostrar                                              |
| --------------------------------------- | -------------- | --------------------------------------------------------- |
| Fernanda Lima (Gerente de RH)           | administradora | visão da empresa toda, cadastro, movimentações, estrutura |
| Camila Rocha (Head de Customer Success) | gestora        | vê só a si e a sua equipe (17 pessoas)                    |
| Mariana Barbosa (CSM, equipe da Camila) | colaboradora   | vê só a própria ficha, sem edição                         |

## O que é importado hoje

| Aba                                     | Destino                                                 | Situação                    |
| --------------------------------------- | ------------------------------------------------------- | --------------------------- |
| EMPRESA, DEPARTAMENTOS, CARGOS          | empresa, `hr_departments`, `hr_positions`               | importada                   |
| COLABORADORES                           | `hr_employees` + usuário + hierarquia (gestor direto)   | importada                   |
| TAREFAS_CRM                             | módulo Tarefas existente (`action_tasks`), sem duplicar | importada                   |
| MATRIZ_COMPETENCIAS                     | `hr_competencies` + `hr_position_competencies`          | importada (Etapa 2)         |
| DISC                                    | `hr_behavioral_profiles` (origem "importado")           | importada (Etapa 2)         |
| PDI                                     | `hr_development_plans` + ações ligadas a tarefas        | importada (Etapa 2)         |
| FEEDBACKS                               | `hr_feedbacks` (compartilhados)                         | importada (Etapa 2)         |
| TREINAMENTOS                            | `hr_trainings` (catálogo, sem inscrições)               | importada (Etapa 2)         |
| ONBOARDING                              | etapa futura                                            | na base, aguardando a etapa |
| AVALIACOES, 9BOX, METAS                 | Etapa 3                                                 | na base, aguardando a etapa |
| PESQUISAS_CLIMA, RESULTADOS_CLIMA, ENPS | Etapa 4                                                 | na base, aguardando a etapa |

Ajustes feitos na conversão:

- **Situação:** "Ativo" → ativo; "Afastado" → afastado.
- **Tarefas:** "Atrasada" vira pendente, e o atraso é calculado pelo prazo vencido. A base não traz a data de
  conclusão, então as concluídas usam o prazo como data de conclusão.
- **DISC:** em 80 das 100 linhas a coluna "predominante" não bate com os percentuais. O SCI usa o fator de maior
  percentual; empates aparecem com as duas letras (ex.: "IC"). Na demonstração os perfis ficam compartilhados com
  o gestor para mostrar a visão da equipe; no uso real o padrão é **não** compartilhar.
- **PDI:** um plano por pessoa ("PDI 2026–2027"). Em 29 das 30 linhas, `tarefa_crm_id` aponta para a tarefa de
  outra pessoa. Regra: (1) usa a tarefa citada se for da própria pessoa; (2) senão, uma tarefa dela marcada como
  "PDI" na planilha (5 casos); (3) senão, cria a tarefa da ação (24 casos). Nenhuma ação aponta tarefa alheia.
- **Feedbacks:** entram compartilhados, na data da planilha. "Gestor direto" é atribuído ao gestor da pessoa; "Par"
  fica sem autor identificado, porque a planilha não diz quem é o par.
- **Competências:** as 18 da matriz, mais Gestão do tempo, Liderança, Orientação ao cliente e Priorização, citadas
  em PDI, feedbacks e treinamentos; essas quatro entram como comportamentais, com o tipo marcado "a confirmar".
- **Treinamentos:** só o catálogo. A planilha não traz inscrições e nenhuma é inventada.
- A CLI imprime esses tratamentos ao final da importação.
- **Campos que a planilha não traz** (tipo de contratação, modelo de trabalho, telefone) ficam como "não informado".
  Nada é inventado.

## Roteiro sugerido de apresentação (10 min)

1. **Fernanda:** abra o Dashboard RH e mostre quadro, admissões, tempo de casa, distribuição por departamento e
   qualidade do cadastro.
2. **Colaboradores:** filtre "Customer Success" e abra a ficha da Mariana Barbosa. Mostre as tarefas do SCI
   (sem cópia) e o histórico.
3. **Editar:** troque o gestor e veja a movimentação aparecer no histórico, com autor e data.
4. **Entre como Camila:** o dashboard e a lista mostram só a equipe dela. Use isso para falar da LGPD.
5. **Entre como Mariana:** ela vê só a própria ficha, sem botão de edição.
6. **Perfil comportamental (Mariana):** responda o questionário (24 afirmações) e mostre o aviso de uso e a opção
   de compartilhar. Desmarque o compartilhamento e, como Camila, veja que o perfil dela sai da visão da equipe.
7. **PDI (Camila):** na ficha da Mariana, adicione uma ação ao PDI; ela vira tarefa no módulo Tarefas da Mariana.
   Como Mariana, atualize o andamento e veja a tarefa mudar junto.
8. **Feedbacks (Camila):** escreva um feedback; ele fica como rascunho, só ela vê, até confirmar o compartilhamento.
9. **Cargos e Competências / Treinamentos (Fernanda):** matriz de competências por cargo e catálogo ligado às
   competências; inscreva alguém e marque como concluído.
10. **Menu com as próximas etapas** (avaliação, 9Box, clima, assistente de IA): a base já está pronta para elas.

## Testes

- `apps/api/test/demo-rh.test.ts`: importação, reimportação, logins, escopo de cada pessoa comparado com a
  planilha, tarefas atrasadas, movimentações, desligamento e reativação, estrutura e isolamento entre empresas;
  Etapa 2: compartilhamento do perfil, predominante recalculado, PDI ligado só a tarefas da própria pessoa e
  sincronizado, ciclo rascunho → compartilhado do feedback, inscrições e matriz por cargo.
- Roteiro de interface (Playwright) com as três pessoas e no celular: 38 verificações (Etapas 1 e 2), todas
  passando em 08/12/2026. Ele encontrou e motivou a correção de um bug: o formulário de edição abria antes das listas carregarem
  e podia apagar departamento e cargo ao salvar.
