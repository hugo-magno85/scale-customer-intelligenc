#!/usr/bin/env bash
# Liga o conector do Claude (MCP) em um ambiente e faz o deploy.
#   enable-mcp.sh <staging|production> <domínio-do-mcp> <versão>
#   ex.: enable-mcp.sh staging mcp-ci.academiascale.com.br dev-06cced9
# Grava MCP_DOMAIN e gera MCP_AUTH_SECRET no arquivo do ambiente (o segredo nunca é exibido;
# um segredo já existente é mantido). Produção continua exigindo SCI_CONFIRM_PRODUCTION=yes.
set -euo pipefail
ENV_NAME="${1:?ambiente}"; DOMAIN="${2:?domínio do MCP}"; VERSION="${3:?versão}"
[[ "$DOMAIN" =~ ^[a-z0-9.-]+\.[a-z]{2,}$ ]] || { echo "domínio inválido: $DOMAIN" >&2; exit 1; }
SCRIPTS="$(cd "$(dirname "$0")" && pwd)"
ENV_FILE="$(cd "$SCRIPTS/../compose" && pwd)/env/$ENV_NAME.env"
[[ -f "$ENV_FILE" ]] || { echo "falta $ENV_FILE — rode init-env.sh primeiro" >&2; exit 1; }

cp -p "$ENV_FILE" "$ENV_FILE.bak-mcp"
TMP="$(mktemp "$ENV_FILE.XXXX")"; chmod 600 "$TMP"
SECRET="$(grep -E '^MCP_AUTH_SECRET=.{32,}' "$ENV_FILE" | head -1 | cut -d= -f2- || true)"
[[ -n "$SECRET" ]] || SECRET="$(openssl rand -base64 48 | tr -d '\n')"
grep -vE '^(MCP_DOMAIN|MCP_AUTH_SECRET|MCP_LOCAL_PORT)=' "$ENV_FILE" > "$TMP" || true
{
  echo "MCP_LOCAL_PORT=$(grep -E '^MCP_LOCAL_PORT=[0-9]+' "$ENV_FILE" | head -1 | cut -d= -f2 || true)"
  echo "MCP_DOMAIN=$DOMAIN"
  echo "MCP_AUTH_SECRET=$SECRET"
} >> "$TMP"
sed -i 's/^MCP_LOCAL_PORT=$/MCP_LOCAL_PORT=15000/' "$TMP"
mv "$TMP" "$ENV_FILE"
unset SECRET
echo "conector configurado em $ENV_FILE (backup: $ENV_FILE.bak-mcp)"

"$SCRIPTS/deploy.sh" "$ENV_NAME" "$VERSION"
PORT="$(grep -E '^MCP_LOCAL_PORT=' "$ENV_FILE" | cut -d= -f2)"
curl -fsS "http://127.0.0.1:$PORT/healthz" >/dev/null && echo "MCP no ar em 127.0.0.1:$PORT" || echo "aviso: /healthz do MCP não respondeu; veja: docker logs sci-$ENV_NAME-mcp-1" >&2
echo "Falta o proxy do painel: https://$DOMAIN -> http://127.0.0.1:$PORT (SSL, sem buffering)."
