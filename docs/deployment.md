# Implantação, backup e rollback

## Fluxo

1. PR → `develop` com CI verde → workflow `release.yml` publica imagens `dev-<sha>` → deploy em **homologação**.
2. Validação funcional em homologação.
3. PR `develop` → `main`, tag `vX.Y.Z` → imagens versionadas (environment `production` com aprovação manual no GitHub).
4. No servidor: `SCI_CONFIRM_PRODUCTION=yes infrastructure/scripts/deploy.sh production X.Y.Z`
   — só com autorização explícita da Academia Scale.

`deploy.sh` faz backup antes, atualiza `SCI_VERSION`, aplica migrations (serviço `migrate`) e só
conclui quando todos os health checks passam (`up --wait`).

## Rollback

`infrastructure/scripts/rollback.sh <ambiente>` volta para a versão anterior registrada.
Como as migrations seguem **expand/contract** (adicionar → migrar uso → remover em release posterior),
a versão anterior continua compatível com o banco. Em último caso: `restore.sh` restaura um backup em
um banco novo para validação antes da troca.

## Health checks

- API: `GET /health/live`, `GET /health/ready` (verifica banco)
- Worker: `GET :4100/health` (banco + Redis)
- Web: resposta HTTP do Next.js

## Retenção

- Backups: 30 dias locais (`RETENTION_DAYS`) + cópia externa.
- Sessões expiradas/revogadas: removidas diariamente pelo worker após 7 dias.

## Conector do Claude (MCP), opcional

O serviço `mcp` (perfil compose `mcp`) publica o conector do Claude em `https://<MCP_DOMAIN>/mcp`.
`deploy.sh` só o sobe quando o env do ambiente tem `MCP_DOMAIN` e `MCP_AUTH_SECRET` (≥ 32
caracteres; gere com `openssl rand -base64 48`). A imagem `sci-mcp` sai do mesmo `release.yml`.

- Proxy: Caddy do stack (bloco `{$MCP_DOMAIN}`) ou Nginx existente para `127.0.0.1:15000`, com
  buffering desligado (veja `infrastructure/proxy/nginx-site.conf.example`).
- O MCP fala com a API pela rede interna (`http://api:4000/v1`) e guarda o estado OAuth no volume
  `mcpdata`. Senhas do SCI não são guardadas; as chaves de serviço ficam seladas (AES-256-GCM).
- Se existir WAF, libere a faixa de saída da Anthropic `160.79.104.0/21`.
- Uso: Claude (web ou Desktop) → Configurações → Conectores → Adicionar conector personalizado →
  `https://<MCP_DOMAIN>/mcp`. A primeira conexão de cada empresa precisa ser de um admin (cria a chave
  "Claude (conector MCP)" em Integrações → Chaves de serviço). Revogar essa chave desliga o conector
  da empresa.
