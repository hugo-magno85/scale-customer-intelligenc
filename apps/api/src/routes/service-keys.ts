import {
  CreatedServiceKey,
  CreateServiceKeyRequest,
  SERVICE_KEY_PERMISSIONS,
  SERVICE_KEY_PREFIX,
  ServiceKey,
} from "@sci/contracts";
import { and, desc, eq, isNull, serviceKeys, sql, users, type Tx } from "@sci/db";
import { generateToken, hashToken } from "@sci/security";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { audit } from "../lib/audit.js";
import { badRequest, notFound } from "../lib/errors.js";
import { requirePermission, requireWebSession, tenantTx } from "../plugins/context.js";

const Id = z.object({ id: z.uuid() });

const columns = {
  id: serviceKeys.id,
  name: serviceKeys.name,
  keyPrefix: serviceKeys.keyPrefix,
  permissions: serviceKeys.permissions,
  expiresAt: serviceKeys.expiresAt,
  lastUsedAt: serviceKeys.lastUsedAt,
  revokedAt: serviceKeys.revokedAt,
  createdByName: users.name,
  createdAt: serviceKeys.createdAt,
};

const list = (tx: Tx) =>
  tx
    .select(columns)
    .from(serviceKeys)
    .leftJoin(users, eq(users.id, serviceKeys.createdBy))
    .orderBy(desc(serviceKeys.createdAt));

/**
 * Chaves de serviço do tenant: credencial de longa duração para integrações (ex.: MCP Server do Claude).
 * Criar e revogar só pela sessão do navegador de quem tem integrations.manage; a chave aparece uma vez.
 */
export async function serviceKeyRoutes(base: FastifyInstance) {
  const app = base.withTypeProvider<ZodTypeProvider>();

  app.get(
    "/service-keys",
    {
      schema: { tags: ["integrations"], response: { 200: z.array(ServiceKey) } },
      preHandler: requirePermission("integrations.read"),
    },
    async (req) => tenantTx(req, list),
  );

  app.post(
    "/service-keys",
    {
      schema: { tags: ["integrations"], body: CreateServiceKeyRequest, response: { 201: CreatedServiceKey } },
      preHandler: [requireWebSession, requirePermission("integrations.manage")],
    },
    async (req, reply) => {
      const mine = req.tenant!.permissions;
      const notAllowed = req.body.permissions.filter(
        (p) => !(SERVICE_KEY_PERMISSIONS as string[]).includes(p),
      );
      if (notAllowed.length)
        throw badRequest(`Permissões administrativas não podem ir numa chave: ${notAllowed.join(", ")}`);
      const notMine = req.body.permissions.filter((p) => !mine.has(p));
      if (notMine.length)
        throw badRequest(`Você não tem estas permissões para conceder: ${notMine.join(", ")}`);

      const key = SERVICE_KEY_PREFIX + generateToken(32);
      const created = await tenantTx(req, async (tx) => {
        const [row] = await tx
          .insert(serviceKeys)
          .values({
            tenantId: req.tenant!.tenantId,
            name: req.body.name,
            keyPrefix: key.slice(0, SERVICE_KEY_PREFIX.length + 6),
            keyHash: hashToken(key),
            permissions: req.body.permissions,
            expiresAt: sql`now() + make_interval(days => ${req.body.expiresInDays})`,
            createdBy: req.auth!.userId,
          })
          .returning({ id: serviceKeys.id });
        await audit(tx, req, {
          action: "service_key.created",
          entityType: "service_key",
          entityId: row!.id,
          metadata: {
            name: req.body.name,
            permissions: req.body.permissions,
            expiresInDays: req.body.expiresInDays,
          },
        });
        return (await list(tx)).find((k) => k.id === row!.id)!;
      });
      return reply.status(201).send({ ...created, key });
    },
  );

  app.post(
    "/service-keys/:id/revoke",
    {
      schema: { tags: ["integrations"], params: Id, response: { 200: ServiceKey } },
      preHandler: [requireWebSession, requirePermission("integrations.manage")],
    },
    async (req) =>
      tenantTx(req, async (tx) => {
        const [row] = await tx
          .update(serviceKeys)
          .set({ revokedAt: sql`now()`, revokedBy: req.auth!.userId })
          .where(and(eq(serviceKeys.id, req.params.id), isNull(serviceKeys.revokedAt)))
          .returning({ id: serviceKeys.id });
        if (!row) {
          const exists = (await list(tx)).find((k) => k.id === req.params.id);
          if (!exists) throw notFound("Chave de serviço");
          return exists; // já revogada: idempotente
        }
        await audit(tx, req, { action: "service_key.revoked", entityType: "service_key", entityId: row.id });
        return (await list(tx)).find((k) => k.id === row.id)!;
      }),
  );
}
