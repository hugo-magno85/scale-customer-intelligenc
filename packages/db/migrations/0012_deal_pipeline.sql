-- =====================================================================
-- 0012 — Funil de negócios (kanban): funis, etapas, negócios ligados a um cliente
-- (empresa da carteira) e histórico do negócio. Estrutura adaptada do Scale OS.
-- =====================================================================

CREATE TABLE pipelines (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  position     int NOT NULL DEFAULT 0,
  archived_at  timestamptz,
  created_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE INDEX pipelines_tenant_idx ON pipelines (tenant_id, position) WHERE archived_at IS NULL;
CREATE TRIGGER pipelines_touch BEFORE UPDATE ON pipelines FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();

CREATE TABLE pipeline_stages (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL,
  pipeline_id  uuid NOT NULL,
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  color        text NOT NULL DEFAULT '#2b47ff' CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
  -- open: em andamento; won/lost: etapas de fechamento (definem o status do negócio)
  kind         text NOT NULL DEFAULT 'open' CHECK (kind IN ('open','won','lost')),
  position     int NOT NULL DEFAULT 0,
  archived_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (pipeline_id, id),
  FOREIGN KEY (tenant_id, pipeline_id) REFERENCES pipelines (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX pipeline_stages_pipeline_idx ON pipeline_stages (pipeline_id, position) WHERE archived_at IS NULL;
CREATE TRIGGER pipeline_stages_touch BEFORE UPDATE ON pipeline_stages FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();

-- Negócio (card do kanban). Sempre ligado a um cliente da carteira (a empresa).
CREATE TABLE deals (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL,
  pipeline_id          uuid NOT NULL,
  stage_id             uuid NOT NULL,
  customer_id          uuid NOT NULL,
  title                text NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  owner_user_id        uuid,
  amount_cents         bigint CHECK (amount_cents IS NULL OR amount_cents >= 0),
  expected_close_date  date,
  description          text CHECK (description IS NULL OR length(description) <= 5000),
  status               text NOT NULL DEFAULT 'open' CHECK (status IN ('open','won','lost')),
  closed_at            timestamptz,
  stage_changed_at     timestamptz NOT NULL DEFAULT now(),
  position             double precision NOT NULL DEFAULT 0,
  archived_at          timestamptz,
  created_by           uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, pipeline_id) REFERENCES pipelines (tenant_id, id),
  -- a etapa precisa ser do mesmo funil
  FOREIGN KEY (pipeline_id, stage_id) REFERENCES pipeline_stages (pipeline_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, owner_user_id) REFERENCES tenant_memberships (tenant_id, user_id)
);
CREATE INDEX deals_board_idx ON deals (pipeline_id, stage_id, position) WHERE archived_at IS NULL;
CREATE INDEX deals_customer_idx ON deals (tenant_id, customer_id);
CREATE TRIGGER deals_touch BEFORE UPDATE ON deals FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();

-- Status vem sempre do tipo da etapa (nunca do cliente da API); registra mudança de etapa.
CREATE OR REPLACE FUNCTION app.deals_derive_status() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE v_kind text; v_archived timestamptz;
BEGIN
  SELECT kind, archived_at INTO v_kind, v_archived FROM pipeline_stages WHERE id = NEW.stage_id;
  IF TG_OP = 'UPDATE' AND NEW.tenant_id <> OLD.tenant_id THEN
    RAISE EXCEPTION 'tenant_id é imutável';
  END IF;
  NEW.status := v_kind;
  IF TG_OP = 'INSERT' OR NEW.stage_id IS DISTINCT FROM OLD.stage_id THEN
    IF v_archived IS NOT NULL THEN
      RAISE EXCEPTION 'Etapa arquivada não recebe negócios' USING ERRCODE = 'P0001';
    END IF;
    NEW.stage_changed_at := now();
    NEW.closed_at := CASE WHEN v_kind = 'open' THEN NULL ELSE now() END;
  ELSE
    NEW.stage_changed_at := OLD.stage_changed_at;
    NEW.closed_at := OLD.closed_at;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    NEW.created_by := OLD.created_by;
    NEW.created_at := OLD.created_at;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER deals_derive_status BEFORE INSERT OR UPDATE ON deals FOR EACH ROW EXECUTE FUNCTION app.deals_derive_status();

-- Histórico do negócio: criação, mudança de etapa, edição, comentário, arquivamento.
CREATE TABLE deal_events (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL,
  deal_id        uuid NOT NULL,
  type           text NOT NULL CHECK (type IN ('created','moved','updated','comment','archived','restored')),
  body           text CHECK (body IS NULL OR length(body) <= 4000),
  data           jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor_user_id  uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, deal_id) REFERENCES deals (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX deal_events_deal_idx ON deal_events (deal_id, created_at DESC);

-- RLS -------------------------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pipelines','pipeline_stages','deals','deal_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant())', t || '_tenant', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO sci_app', t);
  END LOOP;
END $$;
