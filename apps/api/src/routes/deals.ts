import {
  Board,
  BoardQuery,
  CreateDealRequest,
  CreatePipelineRequest,
  CreateStageRequest,
  Deal,
  DealCommentRequest,
  DealDetail,
  MoveDealRequest,
  Pipeline,
  UpdateDealRequest,
  UpdatePipelineRequest,
  UpdateStageRequest,
} from "@sci/contracts";
import { dealEvents, deals, eq, pipelineStages, pipelines, sql, type SQL, type Tx } from "@sci/db";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { badRequest, conflict, notFound, pgCode } from "../lib/errors.js";
import { requirePermission, tenantTx } from "../plugins/context.js";

const Id = z.object({ id: z.uuid() });

/**
 * Funil de negócios (kanban), adaptado do Scale OS. Cada card é um negócio ligado a um
 * cliente da carteira; o status (andamento/ganho/perdido) vem sempre do tipo da etapa.
 * Leitura com customers.read, alterações com customers.manage. Isolamento por RLS.
 */

function dbError(err: unknown): never {
  const code = pgCode(err);
  if (code === "23503") throw badRequest("Cliente, responsável, funil ou etapa inválidos para este tenant");
  if (code === "P0001") throw conflict((err as Error).message);
  throw err;
}

async function listPipelines(tx: Tx, only?: string): Promise<Pipeline[]> {
  const ps = await tx.execute<{
    id: string;
    name: string;
    position: number;
    open_deals: number;
    connection_id: string | null;
  }>(sql`
    SELECT p.id, p.name, p.position, p.connection_id,
      (SELECT count(*)::int FROM deals d WHERE d.pipeline_id = p.id AND d.archived_at IS NULL AND d.status = 'open') AS open_deals
    FROM pipelines p
    WHERE p.archived_at IS NULL ${only ? sql`AND p.id = ${only}` : sql``}
    ORDER BY p.position, p.created_at`);
  if (!ps.rows.length) return [];
  const stages = await tx
    .select({
      id: pipelineStages.id,
      pipelineId: pipelineStages.pipelineId,
      name: pipelineStages.name,
      color: pipelineStages.color,
      kind: pipelineStages.kind,
      position: pipelineStages.position,
    })
    .from(pipelineStages)
    .where(sql`${pipelineStages.archivedAt} IS NULL`)
    .orderBy(pipelineStages.position, pipelineStages.createdAt);
  return ps.rows.map((p) => ({
    id: p.id,
    name: p.name,
    position: p.position,
    openDeals: Number(p.open_deals),
    source: p.connection_id ? ("bitrix24" as const) : null,
    stages: stages.filter((s) => s.pipelineId === p.id),
  }));
}

async function listDeals(tx: Tx, where: SQL): Promise<Deal[]> {
  const r = await tx.execute<Record<string, unknown>>(sql`
    SELECT d.id, d.pipeline_id, d.stage_id, d.customer_id, c.name AS customer_name,
      (SELECT h.classification FROM customer_health_snapshots h
        WHERE h.customer_id = d.customer_id AND h.classification IS NOT NULL
        ORDER BY h.created_at DESC LIMIT 1) AS customer_health,
      hs.score AS customer_score, hs.prev_score AS customer_score_prev,
      mt.calls AS customer_calls, mt.last_call AS customer_last_call,
      d.title, d.owner_user_id, u.name AS owner_name, d.amount_cents, d.expected_close_date::text,
      d.description, d.status, d.closed_at, d.stage_changed_at, d.position,
      d.archived_at IS NOT NULL AS archived, d.connection_id, d.external_url, d.synced_at,
      d.created_at, d.updated_at
    FROM deals d
    JOIN customers c ON c.id = d.customer_id
    LEFT JOIN users u ON u.id = d.owner_user_id
    -- Nota das calls: último Customer Health com nota e o anterior (tendência)
    LEFT JOIN LATERAL (
      SELECT (array_agg(h.score ORDER BY h.created_at DESC))[1] AS score,
        (array_agg(h.score ORDER BY h.created_at DESC))[2] AS prev_score
      FROM (SELECT score, created_at FROM customer_health_snapshots
            WHERE customer_id = d.customer_id AND score IS NOT NULL
            ORDER BY created_at DESC LIMIT 2) h
    ) hs ON true
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS calls, max(coalesce(m.ended_at, m.started_at, m.created_at)) AS last_call
      FROM meetings m WHERE m.customer_id = d.customer_id AND m.status = 'analyzed'
    ) mt ON true
    WHERE ${where}
    ORDER BY d.position, d.created_at`);
  const iso = (v: unknown) => (v == null ? null : new Date(v as string).toISOString());
  return r.rows.map((x) => ({
    id: x.id as string,
    pipelineId: x.pipeline_id as string,
    stageId: x.stage_id as string,
    customerId: x.customer_id as string,
    customerName: x.customer_name as string,
    customerHealth: (x.customer_health as Deal["customerHealth"]) ?? null,
    customerScore: x.customer_score == null ? null : Number(x.customer_score),
    customerScorePrev: x.customer_score_prev == null ? null : Number(x.customer_score_prev),
    customerCalls: Number(x.customer_calls ?? 0),
    customerLastCallAt: iso(x.customer_last_call),
    title: x.title as string,
    ownerUserId: (x.owner_user_id as string | null) ?? null,
    ownerName: (x.owner_name as string | null) ?? null,
    amountCents: x.amount_cents == null ? null : Number(x.amount_cents),
    expectedCloseDate: (x.expected_close_date as string | null) ?? null,
    description: (x.description as string | null) ?? null,
    status: x.status as Deal["status"],
    closedAt: iso(x.closed_at),
    stageChangedAt: iso(x.stage_changed_at)!,
    position: Number(x.position),
    archived: Boolean(x.archived),
    source: x.connection_id ? ("bitrix24" as const) : null,
    externalUrl: (x.external_url as string | null) ?? null,
    syncedAt: iso(x.synced_at),
    createdAt: iso(x.created_at)!,
    updatedAt: iso(x.updated_at)!,
  }));
}

async function getDeal(tx: Tx, id: string) {
  const [d] = await listDeals(tx, sql`d.id = ${id}`);
  if (!d) throw notFound("Negócio");
  return d;
}

const MIRROR_MSG =
  "Este negócio vem do Bitrix24: altere etapa e dados por lá (a plataforma atualiza sozinha)";

async function mirroredPipeline(tx: Tx, pipelineId: string) {
  const [p] = await tx
    .select({ connectionId: pipelines.connectionId })
    .from(pipelines)
    .where(eq(pipelines.id, pipelineId));
  if (!p) throw notFound("Funil");
  return !!p.connectionId;
}

async function event(
  tx: Tx,
  tenantId: string,
  dealId: string,
  actor: string,
  type: (typeof dealEvents.$inferInsert)["type"],
  data: Record<string, unknown> = {},
  body: string | null = null,
) {
  await tx.insert(dealEvents).values({ tenantId, dealId, type, data, body, actorUserId: actor });
}

export async function dealRoutes(base: FastifyInstance) {
  const app = base.withTypeProvider<ZodTypeProvider>();

  // Funis -------------------------------------------------------------------------
  app.get(
    "/pipelines",
    {
      schema: { tags: ["deals"], response: { 200: z.array(Pipeline) } },
      preHandler: requirePermission("customers.read"),
    },
    async (req) => tenantTx(req, (tx) => listPipelines(tx)),
  );

  app.post(
    "/pipelines",
    {
      schema: { tags: ["deals"], body: CreatePipelineRequest, response: { 201: Pipeline } },
      preHandler: requirePermission("customers.manage", "pipelines.manage"),
    },
    async (req, reply) => {
      const p = await tenantTx(req, async (tx) => {
        const tenantId = req.tenant!.tenantId;
        const [{ n } = { n: 0 }] = (
          await tx.execute<{ n: number }>(
            sql`SELECT count(*)::int AS n FROM pipelines WHERE archived_at IS NULL`,
          )
        ).rows;
        const [row] = await tx
          .insert(pipelines)
          .values({ tenantId, name: req.body.name, position: Number(n), createdBy: req.auth!.userId })
          .returning({ id: pipelines.id });
        await tx.insert(pipelineStages).values(
          req.body.stages.map((s, i) => ({
            tenantId,
            pipelineId: row!.id,
            name: s.name,
            kind: s.kind,
            color: s.color ?? (s.kind === "won" ? "#007a40" : s.kind === "lost" ? "#d9481c" : "#2b47ff"),
            position: i,
          })),
        );
        await audit(tx, req, { action: "pipeline.created", entityType: "pipeline", entityId: row!.id });
        return (await listPipelines(tx, row!.id))[0]!;
      });
      return reply.status(201).send(p);
    },
  );

  app.patch(
    "/pipelines/:id",
    {
      schema: { tags: ["deals"], params: Id, body: UpdatePipelineRequest, response: { 200: Pipeline } },
      preHandler: requirePermission("customers.manage", "pipelines.manage"),
    },
    async (req) =>
      tenantTx(req, async (tx) => {
        const r = await tx
          .update(pipelines)
          .set({ name: req.body.name })
          .where(eq(pipelines.id, req.params.id))
          .returning({ id: pipelines.id });
        if (!r.length) throw notFound("Funil");
        await audit(tx, req, { action: "pipeline.updated", entityType: "pipeline", entityId: req.params.id });
        return (await listPipelines(tx, req.params.id))[0]!;
      }),
  );

  app.post(
    "/pipelines/:id/stages",
    {
      schema: { tags: ["deals"], params: Id, body: CreateStageRequest, response: { 201: Pipeline } },
      preHandler: requirePermission("customers.manage", "pipelines.manage"),
    },
    async (req, reply) => {
      const p = await tenantTx(req, async (tx) => {
        const [pl] = await listPipelines(tx, req.params.id);
        if (!pl) throw notFound("Funil");
        if (pl.source) throw conflict("As etapas deste funil vêm do Bitrix24");
        await tx.insert(pipelineStages).values({
          tenantId: req.tenant!.tenantId,
          pipelineId: pl.id,
          name: req.body.name,
          kind: req.body.kind,
          color: req.body.color ?? "#2b47ff",
          position: pl.stages.length,
        });
        await audit(tx, req, { action: "pipeline.stage_created", entityType: "pipeline", entityId: pl.id });
        return (await listPipelines(tx, pl.id))[0]!;
      });
      return reply.status(201).send(p);
    },
  );

  app.patch(
    "/pipeline-stages/:id",
    {
      schema: { tags: ["deals"], params: Id, body: UpdateStageRequest, response: { 200: Pipeline } },
      preHandler: requirePermission("customers.manage", "pipelines.manage"),
    },
    async (req) =>
      tenantTx(req, async (tx) => {
        const [st] = await tx
          .select({ pipelineId: pipelineStages.pipelineId, kind: pipelineStages.kind })
          .from(pipelineStages)
          .where(eq(pipelineStages.id, req.params.id));
        if (!st) throw notFound("Etapa");
        const { archived, ...rest } = req.body;
        // No funil espelhado só a cor é da plataforma; nome, tipo, ordem e existência vêm do CRM
        if (
          (await mirroredPipeline(tx, st.pipelineId)) &&
          (archived !== undefined || rest.name || rest.kind || rest.position !== undefined)
        )
          throw conflict("As etapas deste funil vêm do Bitrix24");
        if (archived) {
          const open = await tx.execute<{ n: number }>(
            sql`SELECT count(*)::int AS n FROM deals WHERE stage_id = ${req.params.id} AND archived_at IS NULL`,
          );
          if (Number(open.rows[0]?.n)) throw conflict("Mova os negócios desta etapa antes de arquivá-la");
        }
        if (rest.kind && rest.kind !== st.kind) {
          // Mudar o tipo da etapa recalcula o status dos negócios dela (o gatilho deriva do tipo)
          await tx
            .update(pipelineStages)
            .set({ kind: rest.kind })
            .where(eq(pipelineStages.id, req.params.id));
          await tx.execute(sql`UPDATE deals SET updated_at = now() WHERE stage_id = ${req.params.id}`);
        }
        await tx
          .update(pipelineStages)
          .set({
            ...rest,
            ...(archived === undefined ? {} : { archivedAt: archived ? new Date().toISOString() : null }),
          })
          .where(eq(pipelineStages.id, req.params.id));
        if (rest.position !== undefined) {
          // Reordena as demais etapas para manter posições contíguas
          await tx.execute(sql`
            WITH o AS (
              SELECT id, row_number() OVER (ORDER BY position, (id = ${req.params.id}) DESC, created_at) - 1 AS p
              FROM pipeline_stages WHERE pipeline_id = ${st.pipelineId} AND archived_at IS NULL)
            UPDATE pipeline_stages s SET position = o.p FROM o WHERE s.id = o.id`);
        }
        await audit(tx, req, {
          action: "pipeline.stage_updated",
          entityType: "pipeline_stage",
          entityId: req.params.id,
          metadata: req.body,
        });
        return (await listPipelines(tx, st.pipelineId))[0]!;
      }),
  );

  // Quadro ------------------------------------------------------------------------
  app.get(
    "/pipelines/:id/board",
    {
      schema: { tags: ["deals"], params: Id, querystring: BoardQuery, response: { 200: Board } },
      preHandler: requirePermission("customers.read"),
    },
    async (req) =>
      tenantTx(req, async (tx) => {
        const [pipeline] = await listPipelines(tx, req.params.id);
        if (!pipeline) throw notFound("Funil");
        const q = req.query;
        const conds: SQL[] = [sql`d.pipeline_id = ${pipeline.id}`, sql`d.archived_at IS NULL`];
        if (q.ownerUserId) conds.push(sql`d.owner_user_id = ${q.ownerUserId}`);
        if (q.customerId) conds.push(sql`d.customer_id = ${q.customerId}`);
        if (q.q) {
          const like = `%${q.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
          conds.push(sql`(d.title ILIKE ${like} OR c.name ILIKE ${like})`);
        }
        return { pipeline, deals: await listDeals(tx, sql.join(conds, sql` AND `)) };
      }),
  );

  // Negócios ----------------------------------------------------------------------
  app.post(
    "/deals",
    {
      schema: { tags: ["deals"], body: CreateDealRequest, response: { 201: Deal } },
      preHandler: requirePermission("customers.manage"),
    },
    async (req, reply) => {
      const d = await tenantTx(req, async (tx) => {
        const b = req.body;
        const tenantId = req.tenant!.tenantId;
        if (await mirroredPipeline(tx, b.pipelineId))
          throw conflict("Crie o negócio no Bitrix24: este funil é atualizado de lá");
        // novo card vai para o topo da coluna
        const top = await tx.execute<{ p: number | null }>(
          sql`SELECT min(position) AS p FROM deals WHERE stage_id = ${b.stageId} AND archived_at IS NULL`,
        );
        const pos = top.rows[0]?.p == null ? 1024 : Number(top.rows[0].p) - 1024;
        const [row] = await tx
          .insert(deals)
          .values({
            tenantId,
            pipelineId: b.pipelineId,
            stageId: b.stageId,
            customerId: b.customerId,
            title: b.title,
            ownerUserId: b.ownerUserId === undefined ? req.auth!.userId : b.ownerUserId,
            amountCents: b.amountCents ?? null,
            expectedCloseDate: b.expectedCloseDate ?? null,
            description: b.description ?? null,
            position: pos,
            createdBy: req.auth!.userId,
          })
          .returning({ id: deals.id });
        await event(tx, tenantId, row!.id, req.auth!.userId, "created", { stageId: b.stageId });
        await audit(tx, req, { action: "deal.created", entityType: "deal", entityId: row!.id });
        return getDeal(tx, row!.id);
      }).catch(dbError);
      return reply.status(201).send(d);
    },
  );

  app.get(
    "/deals/:id",
    {
      schema: { tags: ["deals"], params: Id, response: { 200: DealDetail } },
      preHandler: requirePermission("customers.read"),
    },
    async (req) =>
      tenantTx(req, async (tx) => {
        const d = await getDeal(tx, req.params.id);
        const ev = await tx.execute<Record<string, unknown>>(sql`
          SELECT e.id, e.type, e.body, e.data, u.name AS actor_name, e.created_at
          FROM deal_events e LEFT JOIN users u ON u.id = e.actor_user_id
          WHERE e.deal_id = ${d.id} ORDER BY e.created_at DESC LIMIT 200`);
        return {
          ...d,
          events: ev.rows.map((e) => ({
            id: e.id as string,
            type: e.type as DealDetail["events"][number]["type"],
            body: (e.body as string | null) ?? null,
            data: (e.data as Record<string, unknown>) ?? {},
            actorName: (e.actor_name as string | null) ?? null,
            createdAt: new Date(e.created_at as string).toISOString(),
          })),
        };
      }),
  );

  app.patch(
    "/deals/:id",
    {
      schema: { tags: ["deals"], params: Id, body: UpdateDealRequest, response: { 200: Deal } },
      preHandler: requirePermission("customers.manage"),
    },
    async (req) =>
      tenantTx(req, async (tx) => {
        const before = await getDeal(tx, req.params.id);
        if (before.source) throw conflict(MIRROR_MSG);
        await tx.update(deals).set(req.body).where(eq(deals.id, req.params.id));
        const changed = Object.keys(req.body).filter(
          (k) => (before as Record<string, unknown>)[k] !== (req.body as Record<string, unknown>)[k],
        );
        if (changed.length)
          await event(tx, req.tenant!.tenantId, before.id, req.auth!.userId, "updated", { fields: changed });
        await audit(tx, req, {
          action: "deal.updated",
          entityType: "deal",
          entityId: before.id,
          metadata: req.body,
        });
        return getDeal(tx, before.id);
      }).catch(dbError),
  );

  app.post(
    "/deals/:id/move",
    {
      schema: { tags: ["deals"], params: Id, body: MoveDealRequest, response: { 200: Deal } },
      preHandler: requirePermission("customers.manage"),
    },
    async (req) =>
      tenantTx(req, async (tx) => {
        const before = await getDeal(tx, req.params.id);
        if (before.archived) throw conflict("Negócio arquivado não pode ser movido");
        if (before.source && before.stageId !== req.body.stageId) throw conflict(MIRROR_MSG);
        await tx
          .update(deals)
          .set({ stageId: req.body.stageId, position: req.body.position })
          .where(eq(deals.id, before.id));
        if (before.stageId !== req.body.stageId) {
          const names = await tx.execute<{ id: string; name: string }>(
            sql`SELECT id, name FROM pipeline_stages WHERE id IN (${before.stageId}, ${req.body.stageId})`,
          );
          const name = (id: string) => names.rows.find((r) => r.id === id)?.name ?? null;
          await event(tx, req.tenant!.tenantId, before.id, req.auth!.userId, "moved", {
            from: before.stageId,
            to: req.body.stageId,
            fromName: name(before.stageId),
            toName: name(req.body.stageId),
          });
          await audit(tx, req, {
            action: "deal.moved",
            entityType: "deal",
            entityId: before.id,
            metadata: { from: before.stageId, to: req.body.stageId },
          });
        }
        return getDeal(tx, before.id);
      }).catch(dbError),
  );

  app.post(
    "/deals/:id/comments",
    {
      schema: {
        tags: ["deals"],
        params: Id,
        body: DealCommentRequest,
        response: { 201: z.object({ ok: z.literal(true) }) },
      },
      preHandler: requirePermission("customers.manage"),
    },
    async (req, reply) => {
      await tenantTx(req, async (tx) => {
        const d = await getDeal(tx, req.params.id);
        await event(tx, req.tenant!.tenantId, d.id, req.auth!.userId, "comment", {}, req.body.text);
      });
      return reply.status(201).send({ ok: true as const });
    },
  );

  app.post(
    "/deals/:id/archive",
    {
      schema: {
        tags: ["deals"],
        params: Id,
        body: z.object({ archived: z.boolean() }),
        response: { 200: Deal },
      },
      preHandler: requirePermission("customers.manage"),
    },
    async (req) =>
      tenantTx(req, async (tx) => {
        const d = await getDeal(tx, req.params.id);
        if (d.archived === req.body.archived) return d;
        if (d.source) throw conflict(MIRROR_MSG);
        await tx
          .update(deals)
          .set({ archivedAt: req.body.archived ? new Date().toISOString() : null })
          .where(eq(deals.id, d.id));
        await event(
          tx,
          req.tenant!.tenantId,
          d.id,
          req.auth!.userId,
          req.body.archived ? "archived" : "restored",
        );
        await audit(tx, req, {
          action: req.body.archived ? "deal.archived" : "deal.restored",
          entityType: "deal",
          entityId: d.id,
        });
        return getDeal(tx, d.id);
      }).catch(dbError),
  );

  // Negócios do cliente (página do cliente)
  app.get(
    "/customers/:id/deals",
    {
      schema: { tags: ["deals"], params: Id, response: { 200: z.array(Deal) } },
      preHandler: requirePermission("customers.read"),
    },
    async (req) => tenantTx(req, (tx) => listDeals(tx, sql`d.customer_id = ${req.params.id}`)),
  );
}
