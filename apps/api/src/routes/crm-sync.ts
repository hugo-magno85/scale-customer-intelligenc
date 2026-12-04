import {
  CrmConnectionSettings,
  CrmCustomerSync,
  CrmCustomerSyncState,
  CrmPipeline,
  CustomerCrmRef,
} from "@sci/contracts";
import { bitrixPipelineReader } from "@sci/crm-hub";
import {
  and,
  count,
  crmConnections,
  crmCustomerRefs,
  crmEventHooks,
  customers,
  desc,
  eq,
  integrationSyncs,
  sql,
} from "@sci/db";
import { applyDealEvent, CustomerSyncError, syncPipelineCustomers } from "@sci/jobs";
import { decryptSecret, encryptSecret, generateToken, hashToken, safeEqual } from "@sci/security";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { badRequest, conflict, forbidden, HttpError, notFound } from "../lib/errors.js";
import { requirePermission, tenantTx } from "../plugins/context.js";
import { getKeyring } from "./crm.js";

/**
 * Carteira do CRM (Bitrix24):
 *  - escolha do funil e importação das empresas dos negócios como clientes;
 *  - endereço de eventos (webhook de saída do Bitrix24) para manter a carteira atualizada;
 *  - vínculo do cliente com a empresa/negócio, exibido no centro de comando.
 */
const Id = z.object({ id: z.uuid() });
const BITRIX_EVENTS = new Set(["ONCRMDEALADD", "ONCRMDEALUPDATE", "ONCRMDEALMOVETOCATEGORY"]);

const toCustomerSync = (s: typeof integrationSyncs.$inferSelect): CrmCustomerSync => {
  const r = (s.resultSummary ?? {}) as Partial<CrmCustomerSync>;
  const q = s.requestSummary as { pipelineId?: string };
  return {
    id: s.id,
    status: s.status,
    pipelineId: r.pipelineId ?? q.pipelineId ?? null,
    deals: r.deals ?? 0,
    companies: r.companies ?? 0,
    created: r.created ?? 0,
    updated: r.updated ?? 0,
    matchedExisting: r.matchedExisting ?? 0,
    withoutCompany: r.withoutCompany ?? 0,
    ownersUnmatched: r.ownersUnmatched ?? [],
    truncated: r.truncated ?? false,
    cardsCreated: r.cardsCreated ?? 0,
    cardsUpdated: r.cardsUpdated ?? 0,
    cardsArchived: r.cardsArchived ?? 0,
    error: s.error,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
  };
};

async function bitrixConnection(req: FastifyRequest, id: string) {
  const [c] = await tenantTx(req, (tx) => tx.select().from(crmConnections).where(eq(crmConnections.id, id)));
  if (!c) throw notFound("Conexão");
  if (c.provider !== "bitrix24") throw badRequest("Disponível apenas para o Bitrix24");
  return c;
}

export async function crmSyncRoutes(base: FastifyInstance) {
  const app = base.withTypeProvider<ZodTypeProvider>();
  const deps = () => ({
    database: app.database,
    keyring: getKeyring(),
    log: {
      info: (o: object, m: string) => app.log.info(o, m),
      warn: (o: object, m: string) => app.log.warn(o, m),
    },
  });

  // Funis do Bitrix24 (consulta real) ------------------------------------------------
  app.get(
    "/crm/connections/:id/pipelines",
    {
      schema: { tags: ["crm"], params: Id, response: { 200: z.array(CrmPipeline) } },
      preHandler: requirePermission("integrations.manage"),
    },
    async (req) => {
      const c = await bitrixConnection(req, req.params.id);
      if (c.status !== "active" || !c.encryptedCredentials)
        throw conflict("Valide a conexão com o Bitrix24 antes de escolher o funil");
      const secret = decryptSecret(c.encryptedCredentials, getKeyring(), req.tenant!.tenantId);
      try {
        return await bitrixPipelineReader(secret, c.externalAccountId).listPipelines();
      } catch (err) {
        throw new HttpError(502, "crm_error", (err as Error).message);
      }
    },
  );

  // Situação da carteira importada --------------------------------------------------
  app.get(
    "/crm/connections/:id/customer-sync",
    {
      schema: { tags: ["crm"], params: Id, response: { 200: CrmCustomerSyncState } },
      preHandler: requirePermission("integrations.read"),
    },
    async (req) =>
      tenantTx(req, async (tx) => {
        const [c] = await tx
          .select({ id: crmConnections.id })
          .from(crmConnections)
          .where(eq(crmConnections.id, req.params.id));
        if (!c) throw notFound("Conexão");
        const [n] = await tx
          .select({ n: count() })
          .from(crmCustomerRefs)
          .where(eq(crmCustomerRefs.connectionId, c.id));
        const [last] = await tx
          .select()
          .from(integrationSyncs)
          .where(
            and(eq(integrationSyncs.connectionId, c.id), eq(integrationSyncs.operation, "customer_sync")),
          )
          .orderBy(desc(integrationSyncs.createdAt))
          .limit(1);
        const [hook] = await tx.select().from(crmEventHooks).where(eq(crmEventHooks.connectionId, c.id));
        return {
          linkedCustomers: Number(n?.n ?? 0),
          lastSync: last ? toCustomerSync(last) : null,
          events: {
            configured: !!hook,
            hasAppToken: !!hook?.encryptedAppToken,
            lastEventAt: hook?.lastEventAt ?? null,
          },
        };
      }),
  );

  // Importa agora (em segundo plano; a tela acompanha pelo GET) -----------------------
  app.post(
    "/crm/connections/:id/customer-sync",
    {
      schema: { tags: ["crm"], params: Id, response: { 202: z.object({ started: z.literal(true) }) } },
      preHandler: requirePermission("integrations.manage"),
    },
    async (req, reply) => {
      const c = await bitrixConnection(req, req.params.id);
      const settings = CrmConnectionSettings.parse(c.settings ?? {});
      if (c.status !== "active") throw conflict("Valide a conexão com o Bitrix24 antes de importar");
      if (!settings.syncPipelineId) throw conflict("Escolha o funil da carteira antes de importar");
      const running = await tenantTx(req, (tx) =>
        tx
          .select({ id: integrationSyncs.id })
          .from(integrationSyncs)
          .where(
            and(
              eq(integrationSyncs.connectionId, c.id),
              eq(integrationSyncs.operation, "customer_sync"),
              eq(integrationSyncs.status, "running"),
              sql`${integrationSyncs.updatedAt} > now() - interval '15 minutes'`,
            ),
          ),
      );
      if (running.length) throw conflict("Já existe uma importação em andamento");
      await tenantTx(req, (tx) =>
        audit(tx, req, {
          action: "crm.customer_sync.started",
          entityType: "crm_connection",
          entityId: c.id,
          metadata: { pipelineId: settings.syncPipelineId },
        }),
      );
      const tenantId = req.tenant!.tenantId;
      const userId = req.auth!.userId;
      void syncPipelineCustomers(deps(), { tenantId, connectionId: c.id, requestedBy: userId }).catch(
        (err) => {
          if (!(err instanceof CustomerSyncError)) app.log.error({ err }, "importação da carteira falhou");
        },
      );
      return reply.status(202).send({ started: true });
    },
  );

  // Endereço de eventos (webhook de saída) ------------------------------------------
  app.post(
    "/crm/connections/:id/events-hook",
    {
      schema: { tags: ["crm"], params: Id, response: { 200: z.object({ url: z.string() }) } },
      preHandler: requirePermission("integrations.manage"),
    },
    async (req) => {
      const c = await bitrixConnection(req, req.params.id);
      // A chave só aparece agora; gerar de novo invalida o endereço anterior.
      const key = generateToken(24);
      await tenantTx(req, async (tx) => {
        await tx
          .insert(crmEventHooks)
          .values({ connectionId: c.id, tenantId: req.tenant!.tenantId, keyHash: hashToken(key) })
          .onConflictDoUpdate({
            target: crmEventHooks.connectionId,
            set: { keyHash: hashToken(key), encryptedAppToken: null, lastEventAt: null },
          });
        await audit(tx, req, {
          action: "crm.events_hook.generated",
          entityType: "crm_connection",
          entityId: c.id,
        });
      });
      return { url: `${req.protocol}://${req.host}/v1/integrations/bitrix24/events/${key}` };
    },
  );

  app.put(
    "/crm/connections/:id/events-hook/token",
    {
      schema: {
        tags: ["crm"],
        params: Id,
        body: z.object({
          token: z
            .string()
            .trim()
            .regex(/^[A-Za-z0-9]{16,128}$/, "Token inválido"),
        }),
        response: { 204: z.null() },
      },
      preHandler: requirePermission("integrations.manage"),
    },
    async (req, reply) => {
      const c = await bitrixConnection(req, req.params.id);
      const encrypted = encryptSecret(req.body.token, getKeyring(), req.tenant!.tenantId);
      await tenantTx(req, async (tx) => {
        const r = await tx
          .update(crmEventHooks)
          .set({ encryptedAppToken: encrypted })
          .where(eq(crmEventHooks.connectionId, c.id))
          .returning({ id: crmEventHooks.connectionId });
        if (!r.length) throw conflict("Gere o endereço de eventos antes de informar o token");
        await audit(tx, req, {
          action: "crm.events_hook.token_set",
          entityType: "crm_connection",
          entityId: c.id,
        });
      });
      return reply.status(204).send(null);
    },
  );

  // Vínculo do cliente com o CRM (centro de comando) ------------------------------------
  app.get(
    "/customers/:id/crm-refs",
    {
      schema: { tags: ["crm"], params: Id, response: { 200: z.array(CustomerCrmRef) } },
      preHandler: requirePermission("customers.read"),
    },
    async (req) =>
      tenantTx(req, async (tx) => {
        const [cu] = await tx
          .select({ id: customers.id })
          .from(customers)
          .where(eq(customers.id, req.params.id));
        if (!cu) throw notFound("Cliente");
        const rows = await tx
          .select()
          .from(crmCustomerRefs)
          .where(eq(crmCustomerRefs.customerId, cu.id))
          .orderBy(desc(crmCustomerRefs.syncedAt));
        return rows.map((r) => ({
          provider: r.provider,
          connectionId: r.connectionId,
          companyId: r.externalCompanyId,
          companyName: r.companyName,
          companyUrl: r.companyUrl,
          dealId: r.externalDealId,
          dealTitle: r.dealTitle,
          dealStage: r.dealStage,
          dealUrl: r.dealUrl,
          ownerName: r.ownerName,
          syncedAt: r.syncedAt,
        }));
      }),
  );

  // Recebimento público dos eventos do Bitrix24 (sem sessão) --------------------------
  await app.register(async (pub) => {
    // O Bitrix24 envia application/x-www-form-urlencoded com chaves no formato data[FIELDS][ID]
    pub.addContentTypeParser(
      "application/x-www-form-urlencoded",
      { parseAs: "string", bodyLimit: 64 * 1024 },
      (_req, body, done) => {
        try {
          done(null, Object.fromEntries(new URLSearchParams(body as string)));
        } catch (err) {
          done(err as Error, undefined);
        }
      },
    );
    pub.post(
      "/integrations/bitrix24/events/:key",
      {
        schema: { hide: true },
        config: { rateLimit: { max: 300, timeWindow: "1 minute" } },
      },
      async (req, reply) => {
        const { key } = req.params as { key: string };
        if (!/^[A-Za-z0-9_-]{20,64}$/.test(key)) throw notFound("Endereço");
        const b = (req.body ?? {}) as Record<string, string>;
        const found = await app.database.db.execute<{ tenant_id: string; connection_id: string }>(
          sql`SELECT * FROM app.resolve_crm_event_hook(${hashToken(key)})`,
        );
        const hook = found.rows[0];
        if (!hook) throw notFound("Endereço");
        const tenantId = hook.tenant_id;
        const connectionId = hook.connection_id;
        const { conn, appToken } = await app.database.withContext({ tenantId, userId: null }, async (tx) => {
          const [h] = await tx
            .select()
            .from(crmEventHooks)
            .where(eq(crmEventHooks.connectionId, connectionId));
          const [cn] = await tx.select().from(crmConnections).where(eq(crmConnections.id, connectionId));
          return { conn: cn, appToken: h?.encryptedAppToken ?? null };
        });
        if (!conn || conn.status === "disabled") throw notFound("Endereço");
        // Autenticidade: o token de aplicação do webhook de saída precisa estar cadastrado e conferir.
        if (!appToken) throw forbidden("Token do webhook de saída não cadastrado na plataforma");
        const sent = b["auth[application_token]"] ?? "";
        if (!sent || !safeEqual(sent, decryptSecret(appToken, getKeyring(), tenantId)))
          throw forbidden("Token inválido");
        const domain = (b["auth[domain]"] ?? "").toLowerCase();
        if (domain && domain !== conn.externalAccountId.toLowerCase()) throw forbidden("Portal diferente");

        const event = (b.event ?? "").toUpperCase();
        const dealId = b["data[FIELDS][ID]"] ?? "";
        await app.database.withContext({ tenantId, userId: null }, (tx) =>
          tx
            .update(crmEventHooks)
            .set({ lastEventAt: sql`now()` })
            .where(eq(crmEventHooks.connectionId, connectionId)),
        );
        if (!BITRIX_EVENTS.has(event) || !/^\d{1,12}$/.test(dealId))
          return reply.send({ ok: true, ignored: true });
        // Responde já; a consulta ao Bitrix24 acontece em seguida.
        void applyDealEvent(deps(), { tenantId, connectionId, dealId })
          .then((r) => app.log.info({ connectionId, dealId, event, result: r }, "evento do CRM aplicado"))
          .catch((err) =>
            app.log.warn(
              { connectionId, dealId, event, err: (err as Error).message },
              "evento do CRM falhou",
            ),
          );
        return reply.send({ ok: true });
      },
    );
  });
}
