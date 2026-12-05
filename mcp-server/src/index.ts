#!/usr/bin/env node
import { buildApp } from "./app.js";
import { loadEnv } from "./config/env.js";
import { createHttpApp } from "./transports/http.js";
import { startStdio } from "./transports/stdio.js";
import { errorFields, logger, setLogLevel } from "./utils/logger.js";

async function main() {
  const env = loadEnv();
  setLogLevel(env.LOG_LEVEL);
  const app = buildApp(env);
  if (app.deps.adapter.name === "nao-configurado")
    logger.warn(
      "SYSTEM_API_URL não definida: as ferramentas responderão NOT_CONFIGURED até a integração ser configurada.",
    );

  let close: () => Promise<unknown>;
  if (env.MCP_TRANSPORT === "http") {
    const h = createHttpApp(app);
    const url = await h.listen();
    logger.info("MCP iniciado (Streamable HTTP)", {
      url,
      publicUrl: env.MCP_PUBLIC_URL,
      authMode: env.MCP_AUTH_MODE,
      adapter: app.deps.adapter.name,
    });
    close = () => h.close();
  } else {
    const s = await startStdio(app);
    close = s.close;
  }
  const shutdown = (sig: string) => {
    logger.info("encerrando", { signal: sig });
    void close().finally(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main().catch((e: unknown) => {
  // Nunca imprime segredos: só a mensagem (a validação de ambiente não inclui valores).
  process.stderr.write(
    `[scale-mcp-server] Falha ao iniciar: ${e instanceof Error ? e.message : String(e)}\n`,
  );
  logger.error("falha ao iniciar", errorFields(e));
  process.exit(1);
});
