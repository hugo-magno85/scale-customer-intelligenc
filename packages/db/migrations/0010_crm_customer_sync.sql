-- =====================================================================
-- 0010 — Carteira importada do CRM: cliente ↔ empresa do CRM (com o negócio principal do funil)
-- e endereço de eventos (webhook de saída) por conexão.
-- =====================================================================

-- Vínculo do cliente da plataforma com a empresa no CRM. O negócio principal (do funil escolhido)
-- é usado para vincular automaticamente as reuniões do cliente ao card.
CREATE TABLE crm_customer_refs (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL,
  customer_id          uuid NOT NULL,
  connection_id        uuid NOT NULL,
  provider             text NOT NULL CHECK (provider IN ('bitrix24','pipedrive','rdstation','zoho')),
  external_company_id  text NOT NULL CHECK (length(external_company_id) BETWEEN 1 AND 128),
  company_name         text,
  company_url          text,
  external_deal_id     text CHECK (external_deal_id IS NULL OR length(external_deal_id) BETWEEN 1 AND 128),
  deal_title           text,
  deal_stage           text,
  deal_url             text,
  pipeline_id          text,
  external_owner_id    text,
  owner_name           text,
  synced_at            timestamptz NOT NULL DEFAULT now(),
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, connection_id, external_company_id),
  UNIQUE (tenant_id, connection_id, customer_id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, connection_id) REFERENCES crm_connections (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX crm_customer_refs_customer ON crm_customer_refs (tenant_id, customer_id);
CREATE TRIGGER crm_customer_refs_touch BEFORE UPDATE ON crm_customer_refs FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();

ALTER TABLE crm_customer_refs ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_customer_refs FORCE ROW LEVEL SECURITY;
CREATE POLICY crm_customer_refs_tenant ON crm_customer_refs FOR ALL
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE, DELETE ON crm_customer_refs TO sci_app;

-- Endereço público que recebe os eventos do CRM (webhook de saída). O CRM chama sem sessão:
-- a chave aleatória do endereço (só o hash é guardado) identifica a conexão e o tenant, e o token
-- de aplicação enviado pelo CRM (cifrado, AAD = tenant) confirma a origem.
CREATE TABLE crm_event_hooks (
  connection_id          uuid PRIMARY KEY,
  tenant_id              uuid NOT NULL,
  key_hash               text NOT NULL UNIQUE,
  encrypted_app_token    text,
  last_event_at          timestamptz,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, connection_id) REFERENCES crm_connections (tenant_id, id) ON DELETE CASCADE
);
CREATE TRIGGER crm_event_hooks_touch BEFORE UPDATE ON crm_event_hooks FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();

-- RLS habilitado (não forçado) para a função SECURITY DEFINER resolver a chave sem contexto de tenant.
ALTER TABLE crm_event_hooks ENABLE ROW LEVEL SECURITY;
CREATE POLICY crm_event_hooks_tenant ON crm_event_hooks FOR ALL
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE, DELETE ON crm_event_hooks TO sci_app;

CREATE OR REPLACE FUNCTION app.resolve_crm_event_hook(p_key_hash text)
RETURNS TABLE (tenant_id uuid, connection_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT h.tenant_id, h.connection_id FROM crm_event_hooks h WHERE h.key_hash = p_key_hash
$$;
REVOKE ALL ON FUNCTION app.resolve_crm_event_hook(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.resolve_crm_event_hook(text) TO sci_app;
