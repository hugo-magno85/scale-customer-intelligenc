import { readFileSync } from "node:fs";
import { z } from "zod";

/**
 * Endpoints do contrato genérico. Cada operação pode ser remapeada (método/caminho) por um
 * arquivo JSON (SYSTEM_API_ENDPOINTS_FILE) ou desativada com `null` → a ferramenta responde
 * NOT_CONFIGURED sem simular sucesso. `{id}` é substituído pelo identificador (codificado).
 */
export const OPERATIONS = [
  "customers.search",
  "customers.get",
  "customers.create",
  "customers.update",
  "contacts.search",
  "pipelines.list",
  "deals.search",
  "deals.get",
  "deals.create",
  "deals.update",
  "tasks.search",
  "tasks.create",
  "tasks.update",
  "indicators.get",
  "health.list",
  "churn.list",
  "history.get",
] as const;
export type Operation = (typeof OPERATIONS)[number];

const Endpoint = z.object({
  method: z.enum(["GET", "POST", "PATCH", "PUT"]),
  path: z.string().startsWith("/"),
});
export type Endpoint = z.infer<typeof Endpoint>;

export const DEFAULT_ENDPOINTS: Record<Operation, Endpoint> = {
  "customers.search": { method: "GET", path: "/customers" },
  "customers.get": { method: "GET", path: "/customers/{id}" },
  "customers.create": { method: "POST", path: "/customers" },
  "customers.update": { method: "PATCH", path: "/customers/{id}" },
  "contacts.search": { method: "GET", path: "/contacts" },
  "pipelines.list": { method: "GET", path: "/pipelines" },
  "deals.search": { method: "GET", path: "/deals" },
  "deals.get": { method: "GET", path: "/deals/{id}" },
  "deals.create": { method: "POST", path: "/deals" },
  "deals.update": { method: "PATCH", path: "/deals/{id}" },
  "tasks.search": { method: "GET", path: "/tasks" },
  "tasks.create": { method: "POST", path: "/tasks" },
  "tasks.update": { method: "PATCH", path: "/tasks/{id}" },
  "indicators.get": { method: "GET", path: "/indicators" },
  "health.list": { method: "GET", path: "/health-scores" },
  "churn.list": { method: "GET", path: "/churn-signals" },
  "history.get": { method: "GET", path: "/customers/{id}/history" },
};

export function loadEndpoints(file?: string): Record<Operation, Endpoint | null> {
  const map: Record<Operation, Endpoint | null> = { ...DEFAULT_ENDPOINTS };
  if (!file) return map;
  const raw = JSON.parse(readFileSync(file, "utf8")) as unknown;
  const parsed = z.record(z.enum(OPERATIONS), Endpoint.nullable()).parse(raw);
  return { ...map, ...parsed };
}

export function fillPath(path: string, id?: string) {
  return id === undefined ? path : path.replace("{id}", encodeURIComponent(id));
}
