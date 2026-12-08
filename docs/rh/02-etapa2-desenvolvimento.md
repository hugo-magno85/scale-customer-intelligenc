# RH — Etapa 2: desenvolvimento

Perfil comportamental, competências, PDI, feedbacks e treinamentos. Migration `0017_hr_development.sql`, rotas em
`apps/api/src/routes/hr-development.ts`, contratos em `packages/contracts/src/hr-development.ts`.

## Quem pode o quê

O escopo é o mesmo da ficha (Etapa 1): o RH (`hr.employees.read`) vê todos; o gestor, a si e à equipe direta e
indireta; o colaborador, a si mesmo. Registro fora do escopo responde 404.

| Ação                                               | Quem                                                                                                          |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Criar e alterar PDI, ações, feedbacks e inscrições | gestor da cadeia da pessoa, ou RH com `hr.employees.manage`                                                   |
| Atualizar andamento da própria ação de PDI         | a própria pessoa (só status e %; não altera texto nem cancela)                                                |
| Atualizar a própria inscrição em treinamento       | a própria pessoa (não cancela)                                                                                |
| Catálogo de competências, matriz por cargo, cursos | RH com `hr.employees.manage`                                                                                  |
| Responder o questionário comportamental            | só a própria pessoa                                                                                           |
| Ver perfil comportamental de outra pessoa          | RH com `hr.behavioral.read` (novo, dado ao administrador), ou a cadeia de gestão quando a pessoa compartilhou |

## Perfil comportamental

- Questionário **próprio** de 24 afirmações (escala de 1 a 5), 6 por fator, inspirado nos quatro fatores DISC. Não
  copia instrumento proprietário.
- O aviso fixo na tela diz que não é avaliação psicológica, não mede competência e nunca serve para contratar,
  promover ou desligar.
- Resultado em percentuais (somam 100) e fator predominante calculado pelos percentuais; empates mostram as letras.
- O histórico só recebe novas respostas: o banco não dá permissão de UPDATE nos percentuais, só no compartilhamento.
- Compartilhar com a cadeia de gestão é escolha da pessoa (padrão: não). Vale para todo o histórico dela.
- Toda leitura do perfil de outra pessoa fica na auditoria (`hr.behavioral.viewed`, `hr.behavioral.team_viewed`).

## PDI

- Um PDI tem ações (objetivo, ação, competência, indicador, responsável, prazo, situação e %).
- Ao criar a ação, o SCI cria **uma** tarefa no módulo Tarefas para o usuário vinculado da pessoa (`action_tasks`).
  O banco impede que duas ações apontem a mesma tarefa. Sem usuário vinculado, a ação é salva sem tarefa.
- Mudou a situação da ação, muda a tarefa (não iniciada → pendente, em andamento, concluída, cancelada).
- Progresso do PDI = média das ações não canceladas. Concluída vale 100%.
- Toda mudança de situação na tela pede confirmação.

## Feedbacks

- Nasce como **rascunho**: só quem escreveu vê, edita ou exclui.
- Só chega à pessoa (e à cadeia de gestão e ao RH) depois de o autor confirmar o compartilhamento.
- Compartilhado não pode ser editado nem excluído.
- Nada é enviado automaticamente. Quando a IA de RH chegar (Etapa 5), ela poderá sugerir texto, mas o envio
  continua sendo esse passo humano.

## Treinamentos e competências

- Catálogo de competências (técnica ou comportamental) e a matriz por cargo com o nível esperado de 1 a 5.
- A ficha mostra as competências esperadas do cargo. O nível atual de cada competência depende das avaliações
  (Etapa 3); até lá, o SCI não estima nada.
- Treinamentos ligados a competências; o gestor inscreve a equipe e a pessoa atualiza o próprio andamento.

## Testes

- `apps/api/test/demo-rh.test.ts` (Etapa 2) com os 100 colaboradores da Nexora.
- Roteiro de interface com as três pessoas da demonstração (RH, gestora e colaboradora).
