-- RH — Etapa 3: ciclos de avaliação de desempenho, matriz 9Box e metas.
-- Mesmo escopo das etapas anteriores (regras na API); aqui: integridade, isolamento e RLS.

CREATE TABLE hr_review_cycles (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name          text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  starts_on     date,
  ends_on       date,
  status        text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  created_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_on IS NULL OR starts_on IS NULL OR ends_on >= starts_on),
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX hr_review_cycles_name_uq ON hr_review_cycles (tenant_id, lower(name));

CREATE TABLE hr_reviews (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id               uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  cycle_id                uuid NOT NULL,
  employee_id             uuid NOT NULL,
  -- pending: ninguém respondeu; self_done: autoavaliação enviada; completed: gestor concluiu.
  status                  text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','self_done','completed')),
  self_score              numeric(2,1) CHECK (self_score BETWEEN 1 AND 5),
  self_comment            text CHECK (self_comment IS NULL OR length(self_comment) <= 3000),
  self_submitted_at       timestamptz,
  manager_score           numeric(2,1) CHECK (manager_score BETWEEN 1 AND 5),
  highlight_competency_id uuid,
  develop_competency_id   uuid,
  summary                 text CHECK (summary IS NULL OR length(summary) <= 3000),
  reviewer_user_id        uuid REFERENCES users(id) ON DELETE SET NULL,
  completed_at            timestamptz,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now(),
  UNIQUE (cycle_id, employee_id),
  CHECK ((status = 'completed') = (completed_at IS NOT NULL)),
  CHECK (status <> 'completed' OR (manager_score IS NOT NULL AND summary IS NOT NULL)),
  CHECK ((self_submitted_at IS NULL) = (self_score IS NULL)),
  FOREIGN KEY (tenant_id, cycle_id) REFERENCES hr_review_cycles (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, employee_id) REFERENCES hr_employees (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, highlight_competency_id) REFERENCES hr_competencies (tenant_id, id),
  FOREIGN KEY (tenant_id, develop_competency_id) REFERENCES hr_competencies (tenant_id, id)
);
CREATE INDEX hr_reviews_emp_idx ON hr_reviews (tenant_id, employee_id);
CREATE TRIGGER hr_reviews_touch BEFORE UPDATE ON hr_reviews FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();

-- 9Box: cada posicionamento é um registro (histórico); vale o mais recente.
CREATE TABLE hr_ninebox_placements (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id  uuid NOT NULL,
  cycle_id     uuid,
  performance  numeric(2,1) NOT NULL CHECK (performance BETWEEN 1 AND 5),
  potential    numeric(2,1) NOT NULL CHECK (potential BETWEEN 1 AND 5),
  notes        text CHECK (notes IS NULL OR length(notes) <= 2000),
  source       text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','imported')),
  placed_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  placed_at    timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES hr_employees (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, cycle_id) REFERENCES hr_review_cycles (tenant_id, id) ON DELETE SET NULL (cycle_id)
);
CREATE INDEX hr_ninebox_emp_idx ON hr_ninebox_placements (tenant_id, employee_id, placed_at DESC);

CREATE TABLE hr_goals (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id  uuid NOT NULL,
  period       text NOT NULL CHECK (length(btrim(period)) BETWEEN 1 AND 40),
  indicator    text NOT NULL CHECK (length(btrim(indicator)) BETWEEN 1 AND 160),
  target       numeric(14,2) NOT NULL CHECK (target > 0),
  actual       numeric(14,2) CHECK (actual IS NULL OR actual >= 0),
  status       text NOT NULL DEFAULT 'active' CHECK (status IN ('active','cancelled')),
  created_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES hr_employees (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX hr_goals_emp_idx ON hr_goals (tenant_id, employee_id, period);
CREATE TRIGGER hr_goals_touch BEFORE UPDATE ON hr_goals FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['hr_review_cycles','hr_reviews','hr_ninebox_placements','hr_goals'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant())', t || '_tenant', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE ON hr_review_cycles, hr_reviews, hr_goals TO sci_app;
-- 9Box é histórico: só recebe novos posicionamentos.
GRANT SELECT, INSERT ON hr_ninebox_placements TO sci_app;
