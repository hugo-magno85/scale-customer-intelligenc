-- =====================================================================
-- 0015 — Contatos com o cliente (touchpoints) para o último contato e a inatividade.
-- Último contato = o mais recente entre reuniões realizadas (meetings.started_at) e contatos
-- registrados aqui (ligação, WhatsApp, e-mail, visita...). Premissa: todo cliente ativo precisa
-- ser contatado; quem nunca foi conta como inativo desde o início da relação.
-- =====================================================================

CREATE TABLE customer_touchpoints (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id  uuid NOT NULL,
  channel      text NOT NULL CHECK (channel IN ('call','whatsapp','email','video','in_person','other')),
  occurred_at  timestamptz NOT NULL,
  note         text CHECK (note IS NULL OR length(note) <= 1000),
  created_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX customer_touchpoints_customer_idx ON customer_touchpoints (customer_id, occurred_at DESC);
CREATE INDEX customer_touchpoints_tenant_idx ON customer_touchpoints (tenant_id, occurred_at DESC);
CREATE INDEX meetings_customer_started_idx ON meetings (customer_id, started_at DESC) WHERE customer_id IS NOT NULL;

ALTER TABLE customer_touchpoints ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_touchpoints FORCE ROW LEVEL SECURITY;
CREATE POLICY customer_touchpoints_tenant ON customer_touchpoints FOR ALL
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, DELETE ON customer_touchpoints TO sci_app;
