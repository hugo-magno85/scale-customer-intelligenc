import { CrmConnectionSettings, type CrmRecordSnapshot } from "@sci/contracts";
import { bitrixPipelineReader, type BitrixDeal, type BitrixPipelineReader } from "@sci/crm-hub";
import {
  and,
  crmConnections,
  crmCustomerRefs,
  customers,
  desc,
  eq,
  integrationSyncs,
  meetingCrmLinks,
  ne,
  sql,
  tenantMemberships,
  users,
  type Database,
  type Tx,
} from "@sci/db";
import { decryptSecret, type Keyring } from "@sci/security";
import { archiveCards, customersByCompany, ensureMirror, upsertCard } from "./crm-deal-mirror.js";

/**
 * Carteira importada do CRM (Bitrix24): cada empresa dos negócios do funil escolhido vira um cliente,
 * com o negócio mais recente como "negócio principal". O responsável do negócio vira o responsável
 * do cliente quando o e-mail dele é de um membro do tenant. Receita do cliente não é importada.
 * O funil também é espelhado no kanban: cada negócio com empresa vira um card (com o valor do negócio).
 *
 * Nenhuma chamada ao CRM acontece dentro de transação. Nada é escrito no CRM.
 */
export interface CustomerSyncDeps {
  database: Database;
  keyring: Keyring | null;
  reader?: (secret: string, portal: string) => BitrixPipelineReader;
  log?: { info: (o: object, m: string) => void; warn: (o: object, m: string) => void };
}

export interface CustomerSyncSummary {
  pipelineId: string;
  deals: number;
  companies: number;
  created: number;
  updated: number;
  matchedExisting: number;
  withoutCompany: number;
  ownersUnmatched: string[];
  truncated: boolean;
  cardsCreated: number;
  cardsUpdated: number;
  cardsArchived: number;
}

/** Limite por sincronização (100 páginas de 50 negócios). */
const MAX_DEALS = 5000;
const OPERATION = "customer_sync";

export class CustomerSyncError extends Error {
  constructor(
    message: string,
    public readonly code: "not_ready" | "busy",
  ) {
    super(message);
  }
}

interface ConnCtx {
  tenantId: string;
  connectionId: string;
  pipelineId: string;
  pipelineName: string | null;
  reader: BitrixPipelineReader;
}

async function loadConnection(
  deps: CustomerSyncDeps,
  tenantId: string,
  connectionId: string,
): Promise<ConnCtx> {
  const conn = await deps.database.withContext({ tenantId, userId: null }, async (tx) => {
    const [c] = await tx.select().from(crmConnections).where(eq(crmConnections.id, connectionId));
    return c;
  });
  if (!conn) throw new CustomerSyncError("Conexão não encontrada", "not_ready");
  if (conn.provider !== "bitrix24")
    throw new CustomerSyncError("A importação da carteira está disponível para o Bitrix24", "not_ready");
  if (conn.status !== "active" || !conn.encryptedCredentials)
    throw new CustomerSyncError("Valide a conexão com o Bitrix24 antes de importar", "not_ready");
  const settings = CrmConnectionSettings.parse(conn.settings ?? {});
  if (!settings.syncPipelineId) throw new CustomerSyncError("Escolha o funil da carteira", "not_ready");
  if (!deps.keyring) throw new CustomerSyncError("Cofre de credenciais não configurado", "not_ready");
  const secret = decryptSecret(conn.encryptedCredentials, deps.keyring, tenantId);
  const reader = (deps.reader ?? bitrixPipelineReader)(secret, conn.externalAccountId);
  return {
    tenantId,
    connectionId,
    pipelineId: settings.syncPipelineId,
    pipelineName: settings.syncPipelineName,
    reader,
  };
}

/** E-mail (minúsculo) → usuário, só membros ativos do tenant. */
async function membersByEmail(tx: Tx): Promise<Map<string, string>> {
  const rows = await tx
    .select({ userId: tenantMemberships.userId, email: users.email })
    .from(tenantMemberships)
    .innerJoin(users, eq(users.id, tenantMemberships.userId))
    .where(eq(tenantMemberships.status, "active"));
  return new Map(rows.map((r) => [r.email.trim().toLowerCase(), r.userId]));
}

type Upsert = "created" | "updated" | "matched";

/** Cria ou atualiza o cliente da empresa e grava o negócio como principal. */
async function upsertCustomer(
  tx: Tx,
  ctx: { tenantId: string; connectionId: string; pipelineId: string },
  deal: BitrixDeal,
  company: { id: string; name: string; url: string },
  owner: { id: string; name: string } | null,
  ownerUserId: string | null,
): Promise<Upsert> {
  const name = company.name.slice(0, 200);
  const refFields = {
    companyName: name,
    companyUrl: company.url,
    externalDealId: deal.id,
    dealTitle: deal.title.slice(0, 300),
    dealStage: deal.stage,
    dealUrl: deal.url,
    pipelineId: ctx.pipelineId,
    externalOwnerId: owner?.id ?? null,
    ownerName: owner?.name ?? null,
    syncedAt: sql`now()`,
  };
  const [ref] = await tx
    .select()
    .from(crmCustomerRefs)
    .where(
      and(
        eq(crmCustomerRefs.connectionId, ctx.connectionId),
        eq(crmCustomerRefs.externalCompanyId, company.id),
      ),
    );
  if (ref) {
    await tx
      .update(customers)
      .set({ name, ...(ownerUserId ? { ownerUserId } : {}), updatedAt: sql`now()` })
      .where(eq(customers.id, ref.customerId));
    await tx.update(crmCustomerRefs).set(refFields).where(eq(crmCustomerRefs.id, ref.id));
    return "updated";
  }
  // Cliente já cadastrado à mão com o mesmo nome (e ainda sem vínculo com esta conexão): reaproveita.
  const same = await tx
    .select({ id: customers.id, ownerUserId: customers.ownerUserId })
    .from(customers)
    .where(
      and(
        sql`lower(${customers.name}) = lower(${name})`,
        sql`NOT EXISTS (SELECT 1 FROM crm_customer_refs r WHERE r.customer_id = ${customers.id} AND r.connection_id = ${ctx.connectionId})`,
      ),
    )
    .limit(2);
  let customerId: string;
  let result: Upsert;
  if (same.length === 1) {
    customerId = same[0]!.id;
    if (ownerUserId && !same[0]!.ownerUserId)
      await tx.update(customers).set({ ownerUserId }).where(eq(customers.id, customerId));
    result = "matched";
  } else {
    const [row] = await tx
      .insert(customers)
      .values({ tenantId: ctx.tenantId, name, ownerUserId, status: "active" })
      .returning({ id: customers.id });
    customerId = row!.id;
    result = "created";
  }
  await tx.insert(crmCustomerRefs).values({
    tenantId: ctx.tenantId,
    customerId,
    connectionId: ctx.connectionId,
    provider: "bitrix24",
    externalCompanyId: company.id,
    ...refFields,
  });
  return result;
}

/** Importa (ou atualiza) a carteira a partir dos negócios do funil configurado. */
export async function syncPipelineCustomers(
  deps: CustomerSyncDeps,
  req: { tenantId: string; connectionId: string; requestedBy: string | null },
): Promise<{
  syncId: string;
  status: "succeeded" | "failed";
  summary?: CustomerSyncSummary;
  error?: string;
}> {
  const ctx = await loadConnection(deps, req.tenantId, req.connectionId);
  const tenant = { tenantId: req.tenantId, userId: req.requestedBy };

  const syncId = await deps.database.withContext(tenant, async (tx) => {
    const [running] = await tx
      .select({ id: integrationSyncs.id })
      .from(integrationSyncs)
      .where(
        and(
          eq(integrationSyncs.connectionId, ctx.connectionId),
          eq(integrationSyncs.operation, OPERATION),
          eq(integrationSyncs.status, "running"),
          sql`${integrationSyncs.updatedAt} > now() - interval '15 minutes'`,
        ),
      );
    if (running) throw new CustomerSyncError("Já existe uma importação em andamento", "busy");
    const [row] = await tx
      .insert(integrationSyncs)
      .values({
        tenantId: ctx.tenantId,
        connectionId: ctx.connectionId,
        operation: OPERATION,
        idempotencyKey: `${OPERATION}:${ctx.connectionId}:${Date.now()}`,
        status: "running",
        attempts: 1,
        requestSummary: { provider: "bitrix24", pipelineId: ctx.pipelineId },
        requestedBy: req.requestedBy,
      })
      .returning({ id: integrationSyncs.id });
    return row!.id;
  });

  const summary: CustomerSyncSummary = {
    pipelineId: ctx.pipelineId,
    deals: 0,
    companies: 0,
    created: 0,
    updated: 0,
    matchedExisting: 0,
    withoutCompany: 0,
    ownersUnmatched: [],
    truncated: false,
    cardsCreated: 0,
    cardsUpdated: 0,
    cardsArchived: 0,
  };
  const unmatched = new Set<string>();
  const seen = new Set<string>();
  const seenDeals = new Set<string>();
  try {
    const members = await deps.database.withContext(tenant, membersByEmail);
    const stages = await ctx.reader.listStages(ctx.pipelineId);
    const mirror = await deps.database.withContext(tenant, (tx) => ensureMirror(tx, ctx, stages));
    for await (const page of ctx.reader.listPipelineDeals(ctx.pipelineId)) {
      if (summary.deals >= MAX_DEALS) {
        summary.truncated = true;
        break;
      }
      summary.deals += page.length;
      // Negócio mais recente de cada empresa vira o principal (a lista vem do mais recente)
      const fresh = page.filter((d) => {
        if (!d.companyId) {
          summary.withoutCompany++;
          return false;
        }
        if (seen.has(d.companyId)) return false;
        seen.add(d.companyId);
        return true;
      });
      if (!fresh.length) continue;
      const withCompany = page.filter((d) => d.companyId);
      const companies = fresh.length
        ? await ctx.reader.getCompanies(fresh.map((d) => d.companyId!))
        : new Map<string, { id: string; name: string; url: string }>();
      const owners = await ctx.reader.getUsers(
        withCompany.map((d) => d.ownerId).filter((x): x is string => !!x),
      );
      const ownerOf = (d: BitrixDeal) => {
        const owner = d.ownerId ? (owners.get(d.ownerId) ?? null) : null;
        const ownerUserId = owner?.email ? (members.get(owner.email) ?? null) : null;
        if (owner && !ownerUserId) unmatched.add(owner.email ? `${owner.name} (${owner.email})` : owner.name);
        return { owner, ownerUserId };
      };
      await deps.database.withContext(tenant, async (tx) => {
        for (const d of fresh) {
          const company = companies.get(d.companyId!);
          if (!company) continue;
          const { owner, ownerUserId } = ownerOf(d);
          const r = await upsertCustomer(tx, ctx, d, company, owner, ownerUserId);
          summary.companies++;
          if (r === "created") summary.created++;
          else if (r === "updated") summary.updated++;
          else summary.matchedExisting++;
        }
        // Cards do kanban: todos os negócios do funil com empresa (não só o principal)
        const byCompany = await customersByCompany(
          tx,
          ctx.connectionId,
          withCompany.map((d) => d.companyId!),
        );
        for (const d of withCompany) {
          const customerId = byCompany.get(d.companyId!);
          if (!customerId) continue;
          seenDeals.add(d.id);
          // a lista vem do mais recente para o mais antigo: os mais recentes ficam no topo
          const r = await upsertCard(
            tx,
            ctx,
            mirror,
            d,
            customerId,
            ownerOf(d).ownerUserId,
            seenDeals.size * 1024,
          );
          if (r === "created") summary.cardsCreated++;
          else if (r === "updated") summary.cardsUpdated++;
        }
      });
    }
    if (!summary.truncated)
      summary.cardsArchived = await deps.database.withContext(tenant, (tx) =>
        archiveCards(tx, ctx, { pipelineId: mirror.pipelineId, keepExternalIds: seenDeals }),
      );
    summary.ownersUnmatched = [...unmatched].slice(0, 30);
    await deps.database.withContext(tenant, (tx) =>
      tx
        .update(integrationSyncs)
        .set({ status: "succeeded", resultSummary: { ...summary }, error: null })
        .where(eq(integrationSyncs.id, syncId)),
    );
    deps.log?.info(
      { syncId, ...summary, ownersUnmatched: summary.ownersUnmatched.length },
      "carteira importada do CRM",
    );
    return { syncId, status: "succeeded", summary };
  } catch (err) {
    const error = (err as Error).message.slice(0, 500);
    summary.ownersUnmatched = [...unmatched].slice(0, 30);
    await deps.database.withContext(tenant, (tx) =>
      tx
        .update(integrationSyncs)
        .set({ status: "failed", resultSummary: { ...summary }, error })
        .where(eq(integrationSyncs.id, syncId)),
    );
    deps.log?.warn({ syncId, error }, "falha ao importar carteira do CRM");
    return { syncId, status: "failed", summary, error };
  }
}

/** Evento do CRM (negócio criado, alterado ou movido de funil): atualiza só aquele negócio. */
export async function applyDealEvent(
  deps: CustomerSyncDeps,
  req: { tenantId: string; connectionId: string; dealId: string },
): Promise<"applied" | "ignored" | "no_company" | "not_found"> {
  const ctx = await loadConnection(deps, req.tenantId, req.connectionId);
  const tenant = { tenantId: req.tenantId, userId: null };
  const deal = await ctx.reader.getDeal(req.dealId);
  if (!deal || deal.pipelineId !== ctx.pipelineId) {
    // saiu do funil da carteira (ou foi excluído): o card sai do quadro
    await deps.database.withContext(tenant, (tx) => archiveCards(tx, ctx, { externalId: req.dealId }));
    return deal ? "ignored" : "not_found";
  }
  if (!deal.companyId) return "no_company";
  const company = (await ctx.reader.getCompanies([deal.companyId])).get(deal.companyId);
  if (!company) return "no_company";
  const owner = deal.ownerId ? ((await ctx.reader.getUsers([deal.ownerId])).get(deal.ownerId) ?? null) : null;
  const stages = await ctx.reader.listStages(ctx.pipelineId);
  await deps.database.withContext(tenant, async (tx) => {
    const members = await membersByEmail(tx);
    const ownerUserId = owner?.email ? (members.get(owner.email) ?? null) : null;
    await upsertCustomer(tx, ctx, deal, company, owner, ownerUserId);
    const mirror = await ensureMirror(tx, ctx, stages);
    const customerId = (await customersByCompany(tx, ctx.connectionId, [deal.companyId!])).get(
      deal.companyId!,
    );
    if (customerId) await upsertCard(tx, ctx, mirror, deal, customerId, ownerUserId);
  });
  return "applied";
}

/**
 * Vincula a reunião ao negócio principal do cliente (origem automática).
 * Vínculo manual nunca é substituído. Os dados do card vêm da última sincronização com o CRM.
 */
export async function autoLinkMeetingToCustomer(
  tx: Tx,
  m: { tenantId: string; meetingId: string; customerId: string | null; userId: string | null },
): Promise<boolean> {
  const [current] = await tx
    .select()
    .from(meetingCrmLinks)
    .where(and(eq(meetingCrmLinks.meetingId, m.meetingId), eq(meetingCrmLinks.active, true)));
  if (current?.origin === "manual") return false;
  const [ref] = m.customerId
    ? await tx
        .select({ r: crmCustomerRefs, account: crmConnections.externalAccountId })
        .from(crmCustomerRefs)
        .innerJoin(crmConnections, eq(crmConnections.id, crmCustomerRefs.connectionId))
        .where(
          and(
            eq(crmCustomerRefs.customerId, m.customerId),
            sql`${crmCustomerRefs.externalDealId} IS NOT NULL`,
            ne(crmConnections.status, "disabled"),
          ),
        )
        .orderBy(desc(crmCustomerRefs.syncedAt))
        .limit(1)
    : [];
  if (
    current &&
    ref &&
    current.externalRecordId === ref.r.externalDealId &&
    current.provider === ref.r.provider
  )
    return false;
  if (current)
    await tx
      .update(meetingCrmLinks)
      .set({ active: false, replacedAt: sql`now()`, replacedBy: m.userId })
      .where(eq(meetingCrmLinks.id, current.id));
  if (!ref) return !!current;
  const r = ref.r;
  const snapshot: CrmRecordSnapshot = {
    deal: { id: r.externalDealId!, title: r.dealTitle ?? `Negócio ${r.externalDealId}`, stage: r.dealStage },
    company: { id: r.externalCompanyId, name: r.companyName ?? `Empresa ${r.externalCompanyId}` },
    contact: null,
    owner: r.externalOwnerId
      ? { id: r.externalOwnerId, name: r.ownerName ?? `Usuário ${r.externalOwnerId}` }
      : null,
    recordUrl: r.dealUrl,
  };
  await tx.insert(meetingCrmLinks).values({
    tenantId: m.tenantId,
    meetingId: m.meetingId,
    connectionId: r.connectionId,
    provider: r.provider,
    externalAccountId: ref.account,
    entityType: "deal",
    externalRecordId: r.externalDealId!,
    recordUrl: r.dealUrl,
    customerId: m.customerId,
    recordSnapshot: snapshot,
    validationStatus: "validated",
    validatedAt: r.syncedAt,
    origin: "automatic",
    userId: m.userId,
  });
  return true;
}
