import type { CallContext, SystemAdapter } from "../integrations/adapter.js";
import type { DealInput, Pipeline, PipelineStage } from "../types/domain.js";
import { AppError } from "../utils/errors.js";
import { fold } from "../utils/format.js";

/** Regras de CRM que independem do sistema: resolução de funil/etapa por nome e validações. */
export class CrmService {
  constructor(private readonly a: SystemAdapter) {}

  /** Aceita id ou nome (sem diferenciar maiúsculas/acentos) do funil e da etapa. */
  async resolveStage(
    c: CallContext,
    funil?: string,
    etapa?: string,
  ): Promise<{ pipeline: Pipeline; stage: PipelineStage }> {
    const pipes = await this.a.listPipelines(c);
    if (!pipes.length) throw new AppError("NOT_FOUND", "Esta empresa não tem nenhum funil cadastrado.");
    let pipeline: Pipeline | undefined;
    if (funil) {
      pipeline = pipes.find((p) => p.id === funil) ?? pipes.find((p) => fold(p.name) === fold(funil));
      if (!pipeline)
        throw new AppError(
          "NOT_FOUND",
          `Funil "${funil}" não encontrado. Funis disponíveis: ${pipes.map((p) => p.name).join(", ")}.`,
        );
    } else {
      const writable = pipes.filter((p) => !p.readOnly);
      if (writable.length > 1)
        throw new AppError(
          "VALIDATION",
          `Informe o funil. Disponíveis: ${writable.map((p) => p.name).join(", ")}.`,
        );
      pipeline = writable[0] ?? pipes[0]!;
    }
    let stage: PipelineStage | undefined;
    if (etapa) {
      stage =
        pipeline.stages.find((s) => s.id === etapa) ??
        pipeline.stages.find((s) => fold(s.name) === fold(etapa));
      if (!stage)
        throw new AppError(
          "NOT_FOUND",
          `Etapa "${etapa}" não existe no funil ${pipeline.name}. Etapas: ${pipeline.stages.map((s) => s.name).join(", ")}.`,
        );
    } else {
      stage = pipeline.stages.find((s) => s.kind === "open");
      if (!stage) throw new AppError("VALIDATION", `O funil ${pipeline.name} não tem etapa em andamento.`);
    }
    return { pipeline, stage };
  }

  async createDeal(c: CallContext, i: DealInput & { funil?: string; etapa?: string }) {
    const { pipeline, stage } = await this.resolveStage(c, i.funil, i.etapa);
    if (pipeline.readOnly)
      throw new AppError(
        "CONFLICT",
        `O funil ${pipeline.name} é espelhado de outro sistema e não aceita novos negócios por aqui.`,
      );
    const { funil: _f, etapa: _e, ...rest } = i;
    return this.a.createDeal(c, { ...rest, pipelineId: pipeline.id, stageId: stage.id });
  }

  async updateDeal(c: CallContext, id: string, i: DealInput & { etapa?: string }) {
    const { etapa, ...rest } = i;
    let stageId: string | undefined;
    if (etapa) {
      const current = await this.a.getDeal(c, id);
      const { pipeline, stage } = await this.resolveStage(c, current.pipelineId ?? undefined, etapa);
      if (pipeline.readOnly)
        throw new AppError(
          "CONFLICT",
          `O funil ${pipeline.name} é espelhado de outro sistema: mude a etapa por lá.`,
        );
      stageId = stage.id;
    }
    if (!stageId && Object.values(rest).every((v) => v === undefined))
      throw new AppError("VALIDATION", "Nada para alterar: informe ao menos um campo.");
    return this.a.updateDeal(c, id, { ...rest, stageId });
  }
}
