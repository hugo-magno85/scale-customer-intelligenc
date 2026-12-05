# Publicação do MCP Server no seu servidor

Este guia publica o MCP Server em `https://mcp.suaempresa.com.br/mcp`: Docker com HTTPS por proxy
reverso. Troque o domínio pelo seu.

> Publicar em produção é uma decisão sua. Siga os passos com aprovação explícita.

> **Scale Customer Intelligence:** o jeito recomendado é subir o MCP **junto com o stack do SCI**
> (serviço `mcp`, ligado por `MCP_DOMAIN` e `MCP_AUTH_SECRET` no env do ambiente) com login pela
> conta do SCI. Veja `docs/deployment.md` na raiz do repositório. Este guia cobre o MCP isolado.

## 1. Pré-requisitos

- Servidor Linux com Docker e o plugin Compose.
- DNS: registro `A`/`AAAA` de `mcp.suaempresa.com.br` apontando para o servidor.
- Portas 80 e 443 abertas para o proxy. A porta 3333 **não** deve ficar exposta: o compose a publica
  só em `127.0.0.1`.

## 2. Código e configuração

```bash
cd /opt/academia-scale
git clone <repo> scale-mcp && cd scale-mcp/mcp-server   # ou git pull, se já existir
cp .env.example .env
chmod 600 .env
openssl rand -base64 48          # use como MCP_AUTH_SECRET
```

Preencha o `.env` (veja os comentários do arquivo). Para o Scale Customer Intelligence:

```
NODE_ENV=production
MCP_TRANSPORT=http
MCP_PUBLIC_URL=https://mcp.suaempresa.com.br/mcp
MCP_ALLOWED_HOSTS=mcp.suaempresa.com.br
MCP_TRUST_PROXY=true
MCP_AUTH_MODE=token
MCP_AUTH_SECRET=<gerado acima>
SYSTEM_API_PROFILE=scale-ci
SYSTEM_API_URL=https://api-ci.academiascale.com.br
SYSTEM_API_KEY=<chave sci_svc_... criada em Integrações → Chaves de serviço>
```

Para o login pela conta do SCI (claude.ai e Claude Desktop sem token manual), troque
`SYSTEM_API_KEY` por `MCP_LOGIN_PROVIDER=scale-ci` e mantenha `MCP_DATA_DIR=/data` em volume
persistente.

## 3. Subir

```bash
docker compose up -d --build
docker compose ps                       # deve ficar "healthy"
curl -fsS http://127.0.0.1:3333/healthz
```

## 4. HTTPS no proxy reverso

### Caddy (certificado automático)

```
mcp.suaempresa.com.br {
    encode gzip
    reverse_proxy 127.0.0.1:3333 {
        header_up X-Forwarded-Proto https
        flush_interval -1
    }
}
```

### Nginx

```nginx
server {
    listen 443 ssl http2;
    server_name mcp.suaempresa.com.br;
    ssl_certificate     /etc/letsencrypt/live/mcp.suaempresa.com.br/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/mcp.suaempresa.com.br/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:3333;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_buffering off;              # streaming (SSE) do MCP
        proxy_read_timeout 3600s;
        client_max_body_size 1m;
    }
}
server { listen 80; server_name mcp.suaempresa.com.br; return 301 https://$host$request_uri; }
```

Certificado: `certbot --nginx -d mcp.suaempresa.com.br`.

Se o servidor já usa **Traefik**, publique por labels no compose. Mantenha `X-Forwarded-Proto` e
desligue o buffering.

## 5. Teste de fora

```bash
curl -i https://mcp.suaempresa.com.br/healthz                   # 200
curl -i -X POST https://mcp.suaempresa.com.br/mcp               # 401 + WWW-Authenticate
```

Gere um token para cada pessoa. No perfil `scale-ci`, use em `--user` o **e-mail da pessoa no SCI** e
em `--tenant` o **id da empresa no SCI**:

```bash
docker compose exec mcp node dist/auth/cli.js --user ana@empresa --tenant <id-da-empresa> --roles operador --expires 30d
```

Depois conecte o Claude Code:

```bash
claude mcp add --transport http scale https://mcp.suaempresa.com.br/mcp --header "Authorization: Bearer <token>"
```

Para o Claude Desktop, use a entrada `scale-remoto` em `config/claude_desktop_config.example.json`.

## 6. Operação

| Ação                                        | Comando                                                                   |
| ------------------------------------------- | ------------------------------------------------------------------------- |
| Logs                                        | `docker compose logs -f mcp`                                              |
| Auditoria                                   | `docker compose exec mcp tail -f /data/audit.jsonl`                       |
| Revogar token                               | adicione o `jti` em `MCP_REVOKED_TOKEN_IDS` e rode `docker compose up -d` |
| Trocar o segredo (invalida todos os tokens) | novo `MCP_AUTH_SECRET`, reemita os tokens e rode `docker compose up -d`   |
| Atualizar                                   | `git pull && docker compose up -d --build`                                |
| Rollback                                    | `git checkout <commit anterior> && docker compose up -d --build`          |
| Somente leitura de emergência               | `MCP_READ_ONLY=true` e `docker compose up -d`                             |

Sugestões de alertas:

- `/healthz` fora do ar;
- qualquer log com `TENANT_MISMATCH`;
- picos de `autenticação recusada` ou de `outcome":"denied"`.
