import type { ToolDefinition } from "./registry.js";
import {
  buscarClientes,
  buscarContatos,
  buscarNegocios,
  buscarTarefas,
  consultarHistorico,
  consultarIndicadores,
} from "./consulta.js";
import {
  analisarChurn,
  analisarPerformanceComercial,
  consultarHealthScore,
  gerarRelatorio,
} from "./inteligencia.js";
import {
  atualizarCliente,
  atualizarNegocio,
  atualizarTarefa,
  criarCliente,
  criarNegocio,
  criarTarefa,
} from "./operacoes.js";

/** Catálogo de ferramentas. Para adicionar uma nova, crie-a com defineTool e inclua aqui. */
export const ALL_TOOLS: ToolDefinition[] = [
  buscarClientes,
  buscarContatos,
  buscarNegocios,
  buscarTarefas,
  consultarIndicadores,
  consultarHistorico,
  criarCliente,
  atualizarCliente,
  criarNegocio,
  atualizarNegocio,
  criarTarefa,
  atualizarTarefa,
  analisarPerformanceComercial,
  analisarChurn,
  consultarHealthScore,
  gerarRelatorio,
];
