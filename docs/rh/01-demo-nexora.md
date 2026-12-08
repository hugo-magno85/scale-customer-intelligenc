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

| Aba                                                                 | Destino                                                 | Situação                    |
| ------------------------------------------------------------------- | ------------------------------------------------------- | --------------------------- |
| EMPRESA, DEPARTAMENTOS, CARGOS                                      | empresa, `hr_departments`, `hr_positions`               | importada                   |
| COLABORADORES                                                       | `hr_employees` + usuário + hierarquia (gestor direto)   | importada                   |
| TAREFAS_CRM                                                         | módulo Tarefas existente (`action_tasks`), sem duplicar | importada                   |
| MATRIZ_COMPETENCIAS, DISC, PDI, FEEDBACKS, TREINAMENTOS, ONBOARDING | Etapa 2                                                 | na base, aguardando a etapa |
| AVALIACOES, 9BOX, METAS                                             | Etapa 3                                                 | na base, aguardando a etapa |
| PESQUISAS_CLIMA, RESULTADOS_CLIMA, ENPS                             | Etapa 4                                                 | na base, aguardando a etapa |

Ajustes feitos na conversão:

- **Situação:** "Ativo" → ativo; "Afastado" → afastado.
- **Tarefas:** "Atrasada" vira pendente, e o atraso é calculado pelo prazo vencido. A base não traz a data de
  conclusão, então as concluídas usam o prazo como data de conclusão.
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
6. **Mostre o menu com as próximas etapas** (PDI, 9Box, clima, assistente de IA): a base já está pronta para elas.

## Testes

- `apps/api/test/demo-rh.test.ts`: importação, reimportação, logins, escopo de cada pessoa comparado com a
  planilha, tarefas atrasadas, movimentações, desligamento e reativação, estrutura e isolamento entre empresas.
- Roteiro de interface (Playwright) com as três pessoas e no celular: 23 verificações, todas passando em
  08/12/2026. Ele encontrou e motivou a correção de um bug: o formulário de edição abria antes das listas carregarem
  e podia apagar departamento e cargo ao salvar.
