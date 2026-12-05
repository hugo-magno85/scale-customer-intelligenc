import type { Env } from "../config/env.js";
import { notConfigured } from "../utils/errors.js";
import type { SystemAdapter } from "./adapter.js";
import { GenericAdapter } from "./generic/adapter.js";
import { loadEndpoints } from "./generic/endpoints.js";
import { HttpClient, type HttpClientOptions } from "./http-client.js";
import { ScaleCiAdapter } from "./scale-ci/adapter.js";

/**
 * Escolhe o adaptador do sistema. Sem SYSTEM_API_URL, todas as operações respondem NOT_CONFIGURED
 * (o MCP sobe e lista as ferramentas, mas nunca simula dados nem sucesso).
 */
export function createAdapter(
  env: Env,
  fetchImpl?: typeof fetch,
  credentials: Pick<HttpClientOptions, "apiKey" | "onUnauthorized"> = {},
): SystemAdapter {
  if (!env.SYSTEM_API_URL) return unconfiguredAdapter();
  const http = new HttpClient({
    baseUrl: env.SYSTEM_API_URL,
    apiKey: credentials.apiKey ?? env.SYSTEM_API_KEY,
    onUnauthorized: credentials.onUnauthorized,
    tenantHeader: env.SYSTEM_API_TENANT_HEADER,
    timeoutMs: env.SYSTEM_API_TIMEOUT_MS,
    retries: env.SYSTEM_API_RETRIES,
    fetchImpl,
  });
  if (env.SYSTEM_API_PROFILE === "scale-ci") return new ScaleCiAdapter(http);
  return new GenericAdapter(http, loadEndpoints(env.SYSTEM_API_ENDPOINTS_FILE));
}

export function unconfiguredAdapter(): SystemAdapter {
  return new Proxy({ name: "nao-configurado" } as SystemAdapter, {
    get(target, prop) {
      if (prop === "name") return target.name;
      return () => Promise.reject(notConfigured("Esta operação"));
    },
  });
}
