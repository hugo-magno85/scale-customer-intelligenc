-- =====================================================================
-- 0017 — Módulo RH, Etapa 2: competências, perfil comportamental, PDI, feedbacks e treinamentos.
-- Escopo de acesso aplicado na API (mesmas regras da ficha) + RLS por tenant aqui.
--  * Perfil comportamental: instrumento PRÓPRIO inspirado nos quatro fatores DISC, só para
--    autoconhecimento e desenvolvimento. Nunca é critério de contratação, promoção ou desligamento.
--    Leitura: a própria pessoa; o gestor só se a pessoa compartilhar; o RH com hr.behavioral.read.
--  * Ações do PDI viram tarefas no módulo de tarefas existente (action_tasks), sem tabela paralela.
--  * Feedback nasce como rascunho e só é visto pelo colaborador depois de compartilhado por uma pessoa.
-- =====================================================================

CREATE TABLE hr_competencies (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  type         text NOT NULL CHECK (type IN ('technical','behavioral')),
  description  text CHECK (description IS NULL OR length(description) <= 1000),
  archived_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE UNIQUE INDEX hr_competencies_name_uq ON hr_competencies (tenant_id, lower(name));

CREATE TABLE hr_position_competencies (
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  position_id     uuid NOT NULL,
  competency_id   uuid NOT NULL,
  expected_level  smallint NOT NULL CHECK (expected_level BETWEEN 1 AND 5),
  PRIMARY KEY (position_id, competency_id),
  FOREIGN KEY (tenant_id, position_id) REFERENCES hr_positions (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, competency_id) REFERENCES hr_competencies (tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE hr_behavioral_profiles (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id          uuid NOT NULL,
  source               text NOT NULL CHECK (source IN ('questionnaire','imported')),
  d_pct                smallint NOT NULL CHECK (d_pct BETWEEN 0 AND 100),
  i_pct                smallint NOT NULL CHECK (i_pct BETWEEN 0 AND 100),
  s_pct                smallint NOT NULL CHECK (s_pct BETWEEN 0 AND 100),
  c_pct                smallint NOT NULL CHECK (c_pct BETWEEN 0 AND 100),
  -- Fator(es) de maior percentual, calculado(s) pelos percentuais (empate → mais de uma letra).
  predominant          text NOT NULL CHECK (predominant ~ '^[DISC]{1,4}$'),
  answers              jsonb,
  shared_with_manager  boolean NOT NULL DEFAULT false,
  assessed_at          date NOT NULL DEFAULT current_date,
  created_by           uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  CHECK (d_pct + i_pct + s_pct + c_pct BETWEEN 98 AND 102),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES hr_employees (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX hr_behavioral_profiles_emp_idx ON hr_behavioral_profiles (employee_id, assessed_at DESC, created_at DESC);

CREATE TABLE hr_development_plans (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id   uuid NOT NULL,
  title         text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 160),
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active','completed','cancelled')),
  created_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES hr_employees (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX hr_development_plans_emp_idx ON hr_development_plans (tenant_id, employee_id);
CREATE TRIGGER hr_development_plans_touch BEFORE UPDATE ON hr_development_plans FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();

-- Chave composta para que a ação só aponte para uma tarefa da mesma empresa.
ALTER TABLE action_tasks ADD CONSTRAINT action_tasks_tenant_id_uq UNIQUE (tenant_id, id);

CREATE TABLE hr_development_actions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  plan_id            uuid NOT NULL,
  competency_id      uuid,
  objective          text NOT NULL CHECK (length(btrim(objective)) BETWEEN 1 AND 500),
  action             text NOT NULL CHECK (length(btrim(action)) BETWEEN 1 AND 1000),
  responsible        text CHECK (responsible IS NULL OR length(responsible) <= 120),
  success_indicator  text CHECK (success_indicator IS NULL OR length(success_indicator) <= 500),
  due_date           date,
  status             text NOT NULL DEFAULT 'not_started' CHECK (status IN ('not_started','in_progress','done','cancelled')),
  progress_pct       smallint NOT NULL DEFAULT 0 CHECK (progress_pct BETWEEN 0 AND 100),
  -- Tarefa no módulo de tarefas existente (não duplica): uma tarefa por ação.
  task_id            uuid,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, plan_id) REFERENCES hr_development_plans (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, competency_id) REFERENCES hr_competencies (tenant_id, id),
  FOREIGN KEY (tenant_id, task_id) REFERENCES action_tasks (tenant_id, id) ON DELETE SET NULL (task_id),
  CHECK (status <> 'done' OR progress_pct = 100)
);
CREATE UNIQUE INDEX hr_development_actions_task_uq ON hr_development_actions (task_id) WHERE task_id IS NOT NULL;
CREATE INDEX hr_development_actions_plan_idx ON hr_development_actions (plan_id);
CREATE TRIGGER hr_development_actions_touch BEFORE UPDATE ON hr_development_actions FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();

CREATE TABLE hr_feedbacks (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id     uuid NOT NULL,
  author_user_id  uuid REFERENCES users(id) ON DELETE SET NULL,
  author_role     text NOT NULL CHECK (author_role IN ('manager','peer','hr','other')),
  type            text NOT NULL CHECK (type IN ('recognition','constructive','positive')),
  competency_id   uuid,
  content         text NOT NULL CHECK (length(btrim(content)) BETWEEN 1 AND 3000),
  agreed_action   text CHECK (agreed_action IS NULL OR length(agreed_action) <= 1000),
  status          text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','shared')),
  given_at        date NOT NULL DEFAULT current_date,
  shared_at       timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'shared') = (shared_at IS NOT NULL)),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES hr_employees (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, competency_id) REFERENCES hr_competencies (tenant_id, id)
);
CREATE INDEX hr_feedbacks_emp_idx ON hr_feedbacks (tenant_id, employee_id, given_at DESC);

CREATE TABLE hr_trainings (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  title          text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 160),
  category       text CHECK (category IS NULL OR length(category) <= 60),
  competency_id  uuid,
  format         text CHECK (format IS NULL OR length(format) <= 60),
  hours          numeric(6,1) CHECK (hours IS NULL OR hours > 0),
  audience       text CHECK (audience IS NULL OR length(audience) <= 120),
  status         text NOT NULL DEFAULT 'available' CHECK (status IN ('available','archived')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, competency_id) REFERENCES hr_competencies (tenant_id, id)
);

CREATE TABLE hr_training_enrollments (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  training_id   uuid NOT NULL,
  employee_id   uuid NOT NULL,
  status        text NOT NULL DEFAULT 'enrolled' CHECK (status IN ('enrolled','in_progress','completed','cancelled')),
  completed_at  date,
  created_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (training_id, employee_id),
  CHECK ((status = 'completed') = (completed_at IS NOT NULL)),
  FOREIGN KEY (tenant_id, training_id) REFERENCES hr_trainings (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, employee_id) REFERENCES hr_employees (tenant_id, id) ON DELETE CASCADE
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['hr_competencies','hr_position_competencies','hr_behavioral_profiles',
    'hr_development_plans','hr_development_actions','hr_feedbacks','hr_trainings','hr_training_enrollments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant())', t || '_tenant', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE ON hr_competencies, hr_development_plans, hr_development_actions,
  hr_feedbacks, hr_trainings, hr_training_enrollments TO sci_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON hr_position_competencies TO sci_app;
GRANT DELETE ON hr_feedbacks TO sci_app; -- só rascunhos (regra na API)
-- Perfil comportamental: histórico só recebe novas respostas; o compartilhamento é a única alteração.
GRANT SELECT, INSERT ON hr_behavioral_profiles TO sci_app;
GRANT UPDATE (shared_with_manager) ON hr_behavioral_profiles TO sci_app;

-- Nova permissão: leitura do perfil comportamental de toda a empresa (RH). Concedida ao administrador.
DO $$
DECLARE t record;
BEGIN
  PERFORM set_config('app.platform_admin', 'on', true);
  FOR t IN SELECT id FROM tenants LOOP
    PERFORM set_config('app.tenant_id', t.id::text, true);
    UPDATE roles SET permissions = ARRAY(SELECT DISTINCT unnest(permissions || ARRAY['hr.behavioral.read']))
      WHERE tenant_id = t.id AND system_key = 'tenant_admin';
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
  PERFORM set_config('app.platform_admin', '', true);
END $$;
