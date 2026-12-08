#!/usr/bin/env bash
# Cria a empresa de demonstração "Nexora Tecnologia" (base sintética de RH) na HOMOLOGAÇÃO.
# Recusa produção: dados fictícios não entram em produção.
#   demo-rh.sh staging [--reset] [--admin-email voce@empresa.com]
# As senhas das pessoas da apresentação são geradas na hora e aparecem só no terminal.
set -euo pipefail
ENV_NAME="${1:?ambiente (staging)}"; shift
if [ "$ENV_NAME" != "staging" ]; then
  echo "recusado: a base demonstrativa só pode ser carregada em staging (homologação)" >&2
  exit 1
fi
DIR="$(cd "$(dirname "$0")/../compose" && pwd)"
ENV_FILE="$DIR/env/$ENV_NAME.env"
# shellcheck disable=SC1090
source "$ENV_FILE"
docker compose -p "sci-$ENV_NAME" --env-file "$ENV_FILE" -f "$DIR/stack.yml" run --rm \
  -e DATABASE_OWNER_URL="postgres://sci_owner:${SCI_DB_OWNER_PASSWORD}@postgres:5432/${SCI_DB_NAME}" \
  api node dist/cli/import-demo-rh.js --env "$ENV_NAME" "$@"
