# RH — Etapa 3: desempenho (avaliação, 9Box e metas)

## O que entrega

| Item                | Rota da API                                                                    | Tela                 |
| ------------------- | ------------------------------------------------------------------------------ | -------------------- |
| Ciclos de avaliação | `GET/POST /hr/review-cycles`, `PATCH /hr/review-cycles/:id`                    | `/app/rh/avaliacao`  |
| Avaliações          | `GET /hr/reviews`, `POST /hr/reviews/:id/self`, `POST /hr/reviews/:id/manager` | `/app/rh/avaliacao`  |
| Matriz 9Box         | `GET/POST /hr/ninebox`                                                         | `/app/rh/9box`       |
| Metas               | `GET/POST /hr/goals`, `PATCH /hr/goals/:id`                                    | `/app/rh/metas`      |
| Desempenho na ficha | `GET /hr/employees/:id/performance`                                            | ficha do colaborador |

Banco: migration `0020_hr_performance.sql` (`hr_review_cycles`, `hr_reviews`, `hr_ninebox_placements`,
`hr_goals`), todas com RLS forçada por empresa.

## Visão de cada perfil

| Perfil                     | Avaliação                                                             | 9Box                                  | Metas                                                |
| -------------------------- | --------------------------------------------------------------------- | ------------------------------------- | ---------------------------------------------------- |
| RH (`hr.employees.manage`) | abre, encerra e reabre ciclos; vê e conclui todas                     | empresa toda, menos a própria posição | todas; define e altera; atingimento por departamento |
| Gestor                     | faz a própria autoavaliação; avalia a equipe direta e indireta        | só a equipe                           | as próprias e as da equipe; define metas da equipe   |
| Colaborador                | faz a autoavaliação; vê a nota do gestor só com a avaliação concluída | não vê (aviso de que é da liderança)  | só as próprias; atualiza só o realizado              |

## Regras

- Ninguém avalia a si mesmo como gestor, nem posiciona a si mesmo na 9Box, nem vê a própria posição.
- A nota do gestor só aparece para a pessoa avaliada quando a avaliação está concluída.
- Ciclo encerrado não aceita autoavaliação nem avaliação do gestor.
- Avaliação concluída exige nota do gestor e resumo (garantido também por restrição no banco).
- A 9Box é histórico: reposicionar cria um novo registro, com autor e data; a tela mostra o último. As faixas são
  abaixo de 3 baixo, de 3 a 3,9 médio, 4 ou mais alto. A sugestão de cada quadrante é ponto de partida para a
  conversa e nunca decide sozinha promoção, mérito ou desligamento.
- Atingimento = realizado ÷ meta. Sem realizado registrado, o atingimento fica vazio; nada é estimado.
- Toda alteração pede confirmação na tela e é auditada; abrir a 9Box também é auditado.
- A IA não gera notas, posições nem metas nesta etapa.

## Também nesta entrega

- **Funil:** nova permissão `pipelines.manage` (administrador e gestor, migration 0018). Sem ela, o colaborador
  trabalha os negócios, mas não cria funil nem altera etapas.
- **Tarefas:** visão Kanban além da lista (a escolha fica salva no navegador), filtro "Só as minhas" (ligado por
  padrão para quem não lidera) e cronômetro por tarefa (migration 0019, `task_time_entries`). Um cronômetro por
  pessoa; iniciar outro pausa o anterior; concluir ou cancelar a tarefa pausa o cronômetro. O tempo registrado é
  contexto de esforço e não mede produtividade sozinho.

## Testes

- `apps/api/test/demo-rh.test.ts` (Etapa 3), `apps/api/test/task-timer.test.ts` e o caso do colaborador em
  `apps/api/test/deals.test.ts`.
- Roteiro de interface com Fernanda, Camila e Mariana: 61 verificações passando.
