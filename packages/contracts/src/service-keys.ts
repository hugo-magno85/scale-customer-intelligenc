import { z } from "zod";
import { Uuid } from "./common.js";
import { PERMISSIONS, type Permission } from "./permissions.js";

/** Prefixo das chaves de serviço (identifica o tipo de credencial no cabeçalho Authorization). */
export const SERVICE_KEY_PREFIX = "sci_svc_";

/**
 * Permissões que uma chave de serviço pode carregar. Ficam de fora as administrativas
 * (usuários, papéis, configurações do tenant e gestão de integrações): uma integração
 * nunca administra o próprio acesso. Dados de RH também ficam de fora: o escopo do RH
 * depende de quem é o usuário (própria ficha, equipe), e uma chave não tem pessoa (LGPD).
 */
export const SERVICE_KEY_FORBIDDEN_PERMISSIONS = [
  "tenant.settings.manage",
  "users.manage",
  "roles.manage",
  "integrations.manage",
  "hr.access",
  "hr.employees.read",
  "hr.employees.manage",
  "hr.behavioral.read",
] as const satisfies readonly Permission[];

export const SERVICE_KEY_PERMISSIONS = PERMISSIONS.filter(
  (p) => !(SERVICE_KEY_FORBIDDEN_PERMISSIONS as readonly string[]).includes(p),
) as Permission[];

/** Permissões sugeridas para o MCP Server do Claude (leitura + tarefas, clientes e negócios). */
export const SERVICE_KEY_MCP_PRESET: Permission[] = [
  "customers.read",
  "customers.manage",
  "meetings.read",
  "analyses.read",
  "action_plans.read",
  "action_plans.manage",
  "reports.read",
];

export const ServiceKey = z.object({
  id: Uuid,
  name: z.string(),
  keyPrefix: z.string(),
  permissions: z.array(z.string()),
  expiresAt: z.string().nullable(),
  lastUsedAt: z.string().nullable(),
  revokedAt: z.string().nullable(),
  createdByName: z.string().nullable(),
  createdAt: z.string(),
});
export type ServiceKey = z.infer<typeof ServiceKey>;

export const CreateServiceKeyRequest = z.object({
  name: z.string().trim().min(1).max(80),
  permissions: z
    .array(z.enum(PERMISSIONS))
    .min(1)
    .max(PERMISSIONS.length)
    .transform((ps) => [...new Set(ps)]),
  /** Validade em dias (1–365). Chaves sem validade não são permitidas. */
  expiresInDays: z.number().int().min(1).max(365).default(90),
});
export type CreateServiceKeyRequest = z.infer<typeof CreateServiceKeyRequest>;

/** A chave completa aparece somente nesta resposta. */
export const CreatedServiceKey = ServiceKey.extend({ key: z.string() });
export type CreatedServiceKey = z.infer<typeof CreatedServiceKey>;
