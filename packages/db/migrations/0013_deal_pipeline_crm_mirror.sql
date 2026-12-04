-- =====================================================================
-- 0013 — Funil espelhado do CRM: o funil da carteira do Bitrix24 aparece no kanban,
-- com as etapas e os negócios de lá. A origem (conexão + ID externo) identifica o espelho.
-- O CRM é a fonte: etapa, título, valor e responsável desses cards vêm da sincronização.
-- =====================================================================

ALTER TABLE pipelines
  ADD COLUMN connection_id uuid,
  ADD COLUMN external_id text CHECK (external_id IS NULL OR length(external_id) BETWEEN 1 AND 64),
  ADD CONSTRAINT pipelines_external_pair CHECK ((connection_id IS NULL) = (external_id IS NULL));
CREATE UNIQUE INDEX pipelines_external_uniq ON pipelines (tenant_id, connection_id, external_id)
  WHERE connection_id IS NOT NULL;

ALTER TABLE pipeline_stages
  ADD COLUMN external_id text CHECK (external_id IS NULL OR length(external_id) BETWEEN 1 AND 64);
CREATE UNIQUE INDEX pipeline_stages_external_uniq ON pipeline_stages (pipeline_id, external_id)
  WHERE external_id IS NOT NULL;

ALTER TABLE deals
  ADD COLUMN connection_id uuid,
  ADD COLUMN external_id text CHECK (external_id IS NULL OR length(external_id) BETWEEN 1 AND 64),
  ADD COLUMN external_url text CHECK (external_url IS NULL OR external_url ~ '^https://'),
  ADD COLUMN synced_at timestamptz,
  ADD CONSTRAINT deals_external_pair CHECK ((connection_id IS NULL) = (external_id IS NULL));
CREATE UNIQUE INDEX deals_external_uniq ON deals (tenant_id, connection_id, external_id)
  WHERE connection_id IS NOT NULL;
