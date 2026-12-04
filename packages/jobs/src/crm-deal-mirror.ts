import type { BitrixDeal, BitrixStage } from "@sci/crm-hub";
import {
  and,
  crmCustomerRefs,
  dealEvents,
  deals,
  eq,
  inArray,
  pipelineStages,
  pipelines,
  sql,
  type Tx,
} from "@sci/db";

/**
 * Espelho do funil do CRM no kanban (Bitrix24 → plataforma, só leitura do CRM).
 * O funil escolhido para a carteira vira um funil da plataforma com as mesmas etapas; cada negócio
 * com empresa vira um card ligado ao cliente daquela empresa. Etapa, título, valor, previsão e
 * responsável vêm do CRM; comentários do time ficam só na plataforma.
 */
export interface Mirror {
  pipelineId: string;
  stageByExternal: Map<string, string>;
  stageName: Map<string, string>;
}

const COLORS = { open: "#2b47ff", won: "#007a40", lost: "#d9481c" } as const;

/** Cria/atualiza o funil espelhado e suas etapas; arquiva o espelho de um funil que deixou de ser o escolhido. */
export async function ensureMirror(
  tx: Tx,
  ctx: { tenantId: string; connectionId: string; pipelineId: string; pipelineName: string | null },
  stages: BitrixStage[],
): Promise<Mirror> {
  const name = (ctx.pipelineName?.trim() || `Funil ${ctx.pipelineId}`).slice(0, 80);
  // Funil anterior desta conexão (o usuário trocou o funil da carteira): sai da lista
  await tx
    .update(pipelines)
    .set({ archivedAt: sql`now()` })
    .where(
      and(
        eq(pipelines.connectionId, ctx.connectionId),
        sql`${pipelines.externalId} <> ${ctx.pipelineId}`,
        sql`${pipelines.archivedAt} IS NULL`,
      ),
    );
  let [p] = await tx
    .select({ id: pipelines.id })
    .from(pipelines)
    .where(and(eq(pipelines.connectionId, ctx.connectionId), eq(pipelines.externalId, ctx.pipelineId)));
  if (p) {
    await tx.update(pipelines).set({ name, archivedAt: null }).where(eq(pipelines.id, p.id));
  } else {
    const n = await tx.execute<{ n: number }>(
      sql`SELECT count(*)::int AS n FROM pipelines WHERE archived_at IS NULL`,
    );
    [p] = await tx
      .insert(pipelines)
      .values({
        tenantId: ctx.tenantId,
        name,
        position: Number(n.rows[0]?.n ?? 0),
        connectionId: ctx.connectionId,
        externalId: ctx.pipelineId,
      })
      .returning({ id: pipelines.id });
  }
  const pipelineId = p!.id;

  const existing = await tx
    .select({ id: pipelineStages.id, externalId: pipelineStages.externalId })
    .from(pipelineStages)
    .where(eq(pipelineStages.pipelineId, pipelineId));
  const byExt = new Map(existing.filter((e) => e.externalId).map((e) => [e.externalId!, e.id]));
  const stageByExternal = new Map<string, string>();
  const stageName = new Map<string, string>();
  for (const [i, s] of stages.entries()) {
    const values = {
      name: s.name,
      kind: s.kind,
      color: s.color ?? COLORS[s.kind],
      position: i,
      archivedAt: null,
    };
    let id = byExt.get(s.id);
    if (id) await tx.update(pipelineStages).set(values).where(eq(pipelineStages.id, id));
    else {
      const [row] = await tx
        .insert(pipelineStages)
        .values({ tenantId: ctx.tenantId, pipelineId, externalId: s.id, ...values })
        .returning({ id: pipelineStages.id });
      id = row!.id;
    }
    stageByExternal.set(s.id, id);
    stageName.set(id, s.name);
  }
  // Etapa removida no CRM: sai do quadro quando não tem mais negócios
  const gone = existing.filter((e) => e.externalId && !stageByExternal.has(e.externalId)).map((e) => e.id);
  if (gone.length)
    await tx.execute(sql`
      UPDATE pipeline_stages s SET archived_at = now()
      WHERE s.id IN (${sql.join(
        gone.map((g) => sql`${g}`),
        sql`, `,
      )}) AND s.archived_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM deals d WHERE d.stage_id = s.id AND d.archived_at IS NULL)`);
  return { pipelineId, stageByExternal, stageName };
}

/** Empresa do CRM → cliente da plataforma (vínculo criado pela importação da carteira). */
export async function customersByCompany(tx: Tx, connectionId: string, companyIds: string[]) {
  const list = [...new Set(companyIds)];
  if (!list.length) return new Map<string, string>();
  const rows = await tx
    .select({ company: crmCustomerRefs.externalCompanyId, customerId: crmCustomerRefs.customerId })
    .from(crmCustomerRefs)
    .where(
      and(eq(crmCustomerRefs.connectionId, connectionId), inArray(crmCustomerRefs.externalCompanyId, list)),
    );
  return new Map(rows.map((r) => [r.company, r.customerId]));
}

async function topOf(tx: Tx, stageId: string) {
  const r = await tx.execute<{ p: number | null }>(
    sql`SELECT min(position) AS p FROM deals WHERE stage_id = ${stageId} AND archived_at IS NULL`,
  );
  return r.rows[0]?.p == null ? 1024 : Number(r.rows[0].p) - 1024;
}

/** Cria ou atualiza o card de um negócio do CRM. "skipped" quando a etapa do negócio não é conhecida. */
export async function upsertCard(
  tx: Tx,
  ctx: { tenantId: string; connectionId: string },
  mirror: Mirror,
  deal: BitrixDeal,
  customerId: string,
  ownerUserId: string | null,
  position?: number,
): Promise<"created" | "updated" | "skipped"> {
  const stageId = deal.stage ? mirror.stageByExternal.get(deal.stage) : undefined;
  if (!stageId) return "skipped";
  const fields = {
    pipelineId: mirror.pipelineId,
    customerId,
    title: deal.title.slice(0, 160),
    ownerUserId,
    amountCents: deal.amountCents,
    expectedCloseDate: deal.closeDate,
    externalUrl: deal.url.startsWith("https://") ? deal.url : null,
    syncedAt: sql`now()`,
    archivedAt: null,
  };
  const [cur] = await tx
    .select({ id: deals.id, stageId: deals.stageId, archivedAt: deals.archivedAt })
    .from(deals)
    .where(and(eq(deals.connectionId, ctx.connectionId), eq(deals.externalId, deal.id)));
  if (!cur) {
    const [row] = await tx
      .insert(deals)
      .values({
        tenantId: ctx.tenantId,
        connectionId: ctx.connectionId,
        externalId: deal.id,
        stageId,
        position: position ?? (await topOf(tx, stageId)),
        ...fields,
      })
      .returning({ id: deals.id });
    await tx.insert(dealEvents).values({
      tenantId: ctx.tenantId,
      dealId: row!.id,
      type: "created",
      data: { stageId, source: "bitrix24" },
    });
    return "created";
  }
  const moved = cur.stageId !== stageId;
  await tx
    .update(deals)
    .set({ ...fields, stageId, ...(moved ? { position: await topOf(tx, stageId) } : {}) })
    .where(eq(deals.id, cur.id));
  if (moved)
    await tx.insert(dealEvents).values({
      tenantId: ctx.tenantId,
      dealId: cur.id,
      type: "moved",
      data: {
        from: cur.stageId,
        to: stageId,
        fromName: mirror.stageName.get(cur.stageId) ?? null,
        toName: mirror.stageName.get(stageId) ?? null,
        source: "bitrix24",
      },
    });
  if (cur.archivedAt)
    await tx.insert(dealEvents).values({
      tenantId: ctx.tenantId,
      dealId: cur.id,
      type: "restored",
      data: { source: "bitrix24" },
    });
  return "updated";
}

/** Tira do quadro um card cujo negócio saiu do funil (ou deixou de existir) no CRM. */
export async function archiveCards(
  tx: Tx,
  ctx: { tenantId: string; connectionId: string },
  where: { pipelineId: string; keepExternalIds: Set<string> } | { externalId: string },
): Promise<number> {
  const rows =
    "externalId" in where
      ? await tx
          .update(deals)
          .set({ archivedAt: sql`now()` })
          .where(
            and(
              eq(deals.connectionId, ctx.connectionId),
              eq(deals.externalId, where.externalId),
              sql`${deals.archivedAt} IS NULL`,
            ),
          )
          .returning({ id: deals.id })
      : await tx
          .update(deals)
          .set({ archivedAt: sql`now()` })
          .where(
            and(
              eq(deals.pipelineId, where.pipelineId),
              eq(deals.connectionId, ctx.connectionId),
              sql`${deals.archivedAt} IS NULL`,
              where.keepExternalIds.size
                ? sql`${deals.externalId} NOT IN (${sql.join(
                    [...where.keepExternalIds].map((x) => sql`${x}`),
                    sql`, `,
                  )})`
                : undefined,
            ),
          )
          .returning({ id: deals.id });
  if (rows.length)
    await tx.insert(dealEvents).values(
      rows.map((r) => ({
        tenantId: ctx.tenantId,
        dealId: r.id,
        type: "archived" as const,
        data: { source: "bitrix24", reason: "saiu do funil no CRM" },
      })),
    );
  return rows.length;
}
