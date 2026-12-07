import {
  CreateTouchpointRequest,
  CustomerLastContact,
  InactivityFilters,
  ReportInactivity,
  Touchpoint,
  type HealthClass,
  type InactivityCustomer,
} from "@sci/contracts";
import { sql, type SQL, type Tx } from "@sci/db";
import { loadHealthSettings } from "@sci/jobs";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { badRequest, forbidden, notFound } from "../lib/errors.js";
import { requirePermission, tenantTx } from "../plugins/context.js";
import { customerScope } from "./reports.js";

/**
 * Último contato e inatividade. Contato = reunião realizada (started_at) ou contato registrado.
 * Premissa: todo cliente ativo precisa ser contatado; nunca contatado conta desde o início da
 * relação (ou do cadastro). Dias são contados em datas do calendário (UTC do banco).
 */

/** Todos os contatos até `asOf` (inclusive), um por linha: customer_id, at, source, channel. */
const contactsUntil = (asOf: SQL) => sql`
  SELECT m.customer_id, m.started_at AS at, 'meeting'::text AS source, m.platform::text AS channel
  FROM meetings m
  WHERE m.customer_id IS NOT NULL AND m.started_at IS NOT NULL AND m.started_at::date <= ${asOf}
  UNION ALL
  SELECT t.customer_id, t.occurred_at, 'touchpoint', t.channel
  FROM customer_touchpoints t
  WHERE t.occurred_at::date <= ${asOf}`;

/** CTE `lc`: o contato mais recente de cada cliente até `asOf`. */
const lastContactCte = (asOf: SQL) => sql`
  lc AS (
    SELECT DISTINCT ON (u.customer_id) u.customer_id, u.at, u.source, u.channel
    FROM (${contactsUntil(asOf)}) u
    ORDER BY u.customer_id, u.at DESC
  )`;

/** Dias sem contato em `asOf`: desde o último contato ou, sem contato, desde o início da relação. */
const daysExpr = (asOf: SQL) => sql`greatest(0, ${asOf} - coalesce(
  lc.at::date, c.relationship_started_at, c.created_at::date))::int`;

const Id = z.object({ id: z.uuid() });
const TouchId = z.object({ id: z.uuid(), touchpointId: z.uuid() });

async function goalDays(tx: Tx) {
  return (await loadHealthSettings(tx)).contactGoalDays;
}

async function ensureCustomer(tx: Tx, id: string) {
  const r = await tx.execute<{ id: string }>(sql`SELECT id FROM customers WHERE id = ${id}`);
  if (!r.rows.length) throw notFound("Cliente");
}

export async function lastContactOf(tx: Tx, customerId: string): Promise<CustomerLastContact> {
  const goal = await goalDays(tx);
  const today = sql`current_date`;
  const r = await tx.execute<{
    at: string | null;
    source: "meeting" | "touchpoint" | null;
    channel: string | null;
    days: number;
  }>(sql`WITH ${lastContactCte(today)}
    SELECT lc.at, lc.source, lc.channel, ${daysExpr(today)} AS days
    FROM customers c LEFT JOIN lc ON lc.customer_id = c.id
    WHERE c.id = ${customerId}`);
  const x = r.rows[0];
  if (!x) throw notFound("Cliente");
  return {
    lastContactAt: x.at ? new Date(x.at).toISOString() : null,
    lastContactSource: x.source,
    lastContactChannel: x.channel,
    daysInactive: x.days,
    neverContacted: !x.at,
    overGoal: x.days > goal,
    goalDays: goal,
  };
}

const BUCKETS = (goal: number) => {
  const half = Math.max(1, Math.floor(goal / 2));
  return [
    { key: "fresh", label: `0–${half} dias`, min: 0, max: half },
    { key: "near", label: `${half + 1}–${goal} dias`, min: half + 1, max: goal },
    { key: "over", label: `${goal + 1}–${goal * 2} dias`, min: goal + 1, max: goal * 2 },
    { key: "late", label: `${goal * 2 + 1}–${goal * 3} dias`, min: goal * 2 + 1, max: goal * 3 },
    { key: "critical", label: `Mais de ${goal * 3} dias`, min: goal * 3 + 1, max: null },
  ];
};

const round1 = (n: number) => Math.round(n * 10) / 10;
const avg = (xs: number[]) => (xs.length ? round1(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
function median(xs: number[]) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : round1((s[m - 1]! + s[m]!) / 2);
}

/** Fim de cada um dos 5 meses anteriores + hoje. */
function seriesDates(today: string) {
  const [y, m] = [Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1];
  const out: string[] = [];
  for (let i = 5; i >= 1; i--) out.push(new Date(Date.UTC(y, m - i + 1, 0)).toISOString().slice(0, 10));
  out.push(today);
  return out;
}

async function report(tx: Tx, f: InactivityFilters): Promise<ReportInactivity> {
  const goal = await goalDays(tx);
  const today = sql`current_date`;
  const rows = (
    await tx.execute<{
      id: string;
      name: string;
      segment: string | null;
      owner_user_id: string | null;
      owner_name: string | null;
      mrr_cents: string | number | null;
      classification: HealthClass | null;
      at: string | null;
      source: "meeting" | "touchpoint" | null;
      channel: string | null;
      days: number;
      as_of: string;
    }>(sql`WITH ${customerScope(f)}, ${lastContactCte(today)}
      SELECT fc.id, fc.name, fc.segment, fc.owner_user_id, u.name AS owner_name, fc.mrr_cents,
             fc.classification, lc.at, lc.source, lc.channel, ${daysExpr(today)} AS days,
             current_date::text AS as_of
      FROM fc
      JOIN customers c ON c.id = fc.id
      LEFT JOIN users u ON u.id = fc.owner_user_id
      LEFT JOIN lc ON lc.customer_id = fc.id
      ORDER BY days DESC, lower(fc.name)`)
  ).rows;

  const asOf = rows[0]?.as_of ?? new Date().toISOString().slice(0, 10);
  const days = rows.map((r) => r.days);
  const over = rows.filter((r) => r.days > goal);
  const overMrr = over.filter((r) => r.mrr_cents != null);

  const owners = new Map<string, { ownerUserId: string | null; ownerName: string | null; d: number[] }>();
  for (const r of rows) {
    const k = r.owner_user_id ?? "none";
    const o = owners.get(k) ?? { ownerUserId: r.owner_user_id, ownerName: r.owner_name, d: [] };
    o.d.push(r.days);
    owners.set(k, o);
  }

  const dates = seriesDates(asOf);
  const series = (
    await tx.execute<{ d: string; avg_days: string | null; over_goal: string }>(sql`
      WITH ${customerScope(f)},
      ds AS (SELECT x::date AS d FROM unnest(string_to_array(${dates.join(",")}, ',')) x),
      contacts AS (${contactsUntil(sql`current_date`)}),
      pts AS (
        SELECT ds.d, greatest(0, ds.d - coalesce(
          (SELECT max(k.at)::date FROM contacts k WHERE k.customer_id = c.id AND k.at::date <= ds.d),
          c.relationship_started_at, c.created_at::date))::int AS days
        FROM ds CROSS JOIN fc JOIN customers c ON c.id = fc.id
        WHERE coalesce(c.relationship_started_at, c.created_at::date) <= ds.d
      )
      SELECT ds.d::text AS d, round(avg(pts.days)::numeric, 1)::text AS avg_days,
             count(pts.days) FILTER (WHERE pts.days > ${goal})::text AS over_goal
      FROM ds LEFT JOIN pts ON pts.d = ds.d
      GROUP BY ds.d ORDER BY ds.d`)
  ).rows;

  const customers: InactivityCustomer[] = rows.slice(0, 200).map((r) => ({
    id: r.id,
    name: r.name,
    segment: r.segment,
    ownerName: r.owner_name,
    mrrCents: r.mrr_cents == null ? null : Number(r.mrr_cents),
    healthClass: r.classification,
    lastContactAt: r.at ? new Date(r.at).toISOString() : null,
    lastContactSource: r.source,
    lastContactChannel: r.channel,
    daysInactive: r.days,
    neverContacted: !r.at,
    overGoal: r.days > goal,
  }));

  return {
    asOf,
    goalDays: goal,
    activeCustomers: rows.length,
    contacted: rows.filter((r) => r.at).length,
    neverContacted: rows.filter((r) => !r.at).length,
    avgDaysInactive: avg(days),
    medianDaysInactive: median(days),
    withinGoal: rows.length - over.length,
    overGoal: over.length,
    overGoalShare: rows.length ? round1((over.length / rows.length) * 1000) / 1000 : null,
    overGoalMrrCents: overMrr.length ? overMrr.reduce((a, r) => a + Number(r.mrr_cents), 0) : null,
    buckets: BUCKETS(goal).map((b) => ({
      ...b,
      customers: rows.filter((r) => r.days >= b.min && (b.max === null || r.days <= b.max)).length,
    })),
    byOwner: [...owners.values()]
      .map((o) => ({
        ownerUserId: o.ownerUserId,
        ownerName: o.ownerName,
        customers: o.d.length,
        avgDaysInactive: avg(o.d),
        overGoal: o.d.filter((d) => d > goal).length,
      }))
      .sort((a, b) => b.overGoal - a.overGoal || (b.avgDaysInactive ?? 0) - (a.avgDaysInactive ?? 0)),
    series: series.map((s) => ({
      date: s.d,
      avgDaysInactive: s.avg_days == null ? null : Number(s.avg_days),
      overGoal: Number(s.over_goal),
    })),
    customers,
    filtersApplied: f,
  };
}

export async function inactivityRoutes(base: FastifyInstance) {
  const app = base.withTypeProvider<ZodTypeProvider>();

  app.get(
    "/reports/inactivity",
    {
      schema: { tags: ["reports"], querystring: InactivityFilters, response: { 200: ReportInactivity } },
      preHandler: requirePermission("reports.read"),
    },
    async (req) => tenantTx(req, (tx) => report(tx, req.query)),
  );

  app.get(
    "/customers/:id/last-contact",
    {
      schema: { tags: ["customers"], params: Id, response: { 200: CustomerLastContact } },
      preHandler: requirePermission("customers.read"),
    },
    async (req) => tenantTx(req, (tx) => lastContactOf(tx, req.params.id)),
  );

  app.get(
    "/customers/:id/touchpoints",
    {
      schema: { tags: ["customers"], params: Id, response: { 200: z.array(Touchpoint) } },
      preHandler: requirePermission("customers.read"),
    },
    async (req) =>
      tenantTx(req, async (tx) => {
        await ensureCustomer(tx, req.params.id);
        return (
          await tx.execute<Record<string, string | null>>(sql`
            SELECT t.id, t.customer_id, t.channel, t.occurred_at, t.note, t.created_by, u.name AS created_by_name, t.created_at
            FROM customer_touchpoints t LEFT JOIN users u ON u.id = t.created_by
            WHERE t.customer_id = ${req.params.id}
            ORDER BY t.occurred_at DESC LIMIT 100`)
        ).rows.map(toTouchpoint);
      }),
  );

  app.post(
    "/customers/:id/touchpoints",
    {
      schema: {
        tags: ["customers"],
        params: Id,
        body: CreateTouchpointRequest,
        response: { 201: Touchpoint },
      },
      preHandler: requirePermission("customers.manage"),
    },
    async (req, reply) => {
      const at = req.body.occurredAt ? new Date(req.body.occurredAt) : new Date();
      if (at.getTime() > Date.now() + 5 * 60_000)
        throw badRequest("A data do contato não pode estar no futuro");
      if (at.getUTCFullYear() < 2000) throw badRequest("Data do contato inválida");
      const created = await tenantTx(req, async (tx) => {
        await ensureCustomer(tx, req.params.id);
        const r = await tx.execute<Record<string, string | null>>(sql`
          INSERT INTO customer_touchpoints (tenant_id, customer_id, channel, occurred_at, note, created_by)
          VALUES (${req.tenant!.tenantId}, ${req.params.id}, ${req.body.channel}, ${at.toISOString()},
                  ${req.body.note || null}, ${req.auth!.userId})
          RETURNING id, customer_id, channel, occurred_at, note, created_by, (SELECT name FROM users WHERE id = created_by) AS created_by_name, created_at`);
        const row = toTouchpoint(r.rows[0]!);
        await audit(tx, req, {
          action: "customer.contact_logged",
          entityType: "customer",
          entityId: req.params.id,
          metadata: { touchpointId: row.id, channel: row.channel, occurredAt: row.occurredAt },
        });
        return row;
      });
      return reply.status(201).send(created);
    },
  );

  app.delete(
    "/customers/:id/touchpoints/:touchpointId",
    { schema: { tags: ["customers"], params: TouchId }, preHandler: requirePermission("customers.manage") },
    async (req, reply) => {
      await tenantTx(req, async (tx) => {
        const r = await tx.execute<{ created_by: string | null }>(sql`
          SELECT created_by FROM customer_touchpoints WHERE id = ${req.params.touchpointId} AND customer_id = ${req.params.id}`);
        const t = r.rows[0];
        if (!t) throw notFound("Contato");
        // Quem registrou pode apagar; os demais só com permissão de gestão de reuniões.
        if (t.created_by !== req.auth!.userId && !req.tenant!.permissions.has("meetings.manage"))
          throw forbidden("Só quem registrou o contato ou um gestor pode apagá-lo");
        await tx.execute(sql`DELETE FROM customer_touchpoints WHERE id = ${req.params.touchpointId}`);
        await audit(tx, req, {
          action: "customer.contact_deleted",
          entityType: "customer",
          entityId: req.params.id,
          metadata: { touchpointId: req.params.touchpointId },
        });
      });
      return reply.status(204).send();
    },
  );
}

function toTouchpoint(r: Record<string, string | null>) {
  return {
    id: r.id!,
    customerId: r.customer_id!,
    channel: r.channel as Touchpoint["channel"],
    occurredAt: new Date(r.occurred_at!).toISOString(),
    note: r.note ?? null,
    createdBy: r.created_by ?? null,
    createdByName: r.created_by_name ?? null,
    createdAt: new Date(r.created_at!).toISOString(),
  };
}
