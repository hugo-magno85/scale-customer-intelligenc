-- =====================================================================
-- 0016 — Módulo RH | Gestão de Pessoas — Etapa 1 (fundação).
-- Departamentos, cargos, colaboradores e o histórico de movimentações.
-- O colaborador se relaciona ao usuário já existente (tenant_memberships): não duplica usuário.
-- Escopo de acesso (aplicado na API, além do RLS por tenant):
--   hr.employees.read → todos do tenant; hr.access → a própria ficha + a equipe (direta e indireta).
-- =====================================================================

CREATE TABLE hr_departments (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  description  text CHECK (description IS NULL OR length(description) <= 1000),
  parent_id    uuid,
  archived_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, parent_id) REFERENCES hr_departments (tenant_id, id),
  CHECK (parent_id IS NULL OR parent_id <> id)
);
CREATE UNIQUE INDEX hr_departments_name_uq ON hr_departments (tenant_id, lower(name)) WHERE archived_at IS NULL;
CREATE TRIGGER hr_departments_touch BEFORE UPDATE ON hr_departments FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();

CREATE TABLE hr_positions (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  title            text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 120),
  department_id    uuid,
  level            text CHECK (level IS NULL OR length(level) <= 60),
  description      text CHECK (description IS NULL OR length(description) <= 2000),
  responsibilities text CHECK (responsibilities IS NULL OR length(responsibilities) <= 4000),
  archived_at      timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, department_id) REFERENCES hr_departments (tenant_id, id)
);
CREATE UNIQUE INDEX hr_positions_title_uq ON hr_positions (tenant_id, lower(title), coalesce(level, '')) WHERE archived_at IS NULL;
CREATE TRIGGER hr_positions_touch BEFORE UPDATE ON hr_positions FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();

CREATE TABLE hr_employees (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  -- Usuário do CRM/plataforma já existente; só membros do próprio tenant podem ser vinculados.
  user_id          uuid,
  full_name        text NOT NULL CHECK (length(btrim(full_name)) BETWEEN 1 AND 160),
  email            text CHECK (email IS NULL OR length(email) <= 254),
  phone            text CHECK (phone IS NULL OR length(phone) <= 40),
  department_id    uuid,
  position_id      uuid,
  manager_id       uuid,
  hired_at         date,
  status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active','on_leave','terminated')),
  employment_type  text CHECK (employment_type IS NULL OR employment_type IN ('clt','pj','intern','temporary','other')),
  work_mode        text CHECK (work_mode IS NULL OR work_mode IN ('onsite','hybrid','remote')),
  terminated_at    date,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES tenant_memberships (tenant_id, user_id) ON DELETE SET NULL (user_id),
  FOREIGN KEY (tenant_id, department_id) REFERENCES hr_departments (tenant_id, id),
  FOREIGN KEY (tenant_id, position_id) REFERENCES hr_positions (tenant_id, id),
  FOREIGN KEY (tenant_id, manager_id) REFERENCES hr_employees (tenant_id, id) ON DELETE SET NULL (manager_id),
  CHECK (manager_id IS NULL OR manager_id <> id),
  CHECK ((status = 'terminated') = (terminated_at IS NOT NULL)),
  CHECK (terminated_at IS NULL OR hired_at IS NULL OR terminated_at >= hired_at)
);
CREATE UNIQUE INDEX hr_employees_user_uq ON hr_employees (tenant_id, user_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX hr_employees_email_uq ON hr_employees (tenant_id, lower(email)) WHERE email IS NOT NULL;
CREATE INDEX hr_employees_manager_idx ON hr_employees (tenant_id, manager_id);
CREATE INDEX hr_employees_department_idx ON hr_employees (tenant_id, department_id);
CREATE TRIGGER hr_employees_touch BEFORE UPDATE ON hr_employees FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();

-- Histórico imutável de movimentações (admissão, mudança de área, cargo, gestor, situação, vínculo).
CREATE TABLE hr_employee_events (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id     uuid NOT NULL,
  type            text NOT NULL CHECK (type IN ('created','department_changed','position_changed',
                    'manager_changed','status_changed','user_linked','user_unlinked')),
  details         jsonb NOT NULL DEFAULT '{}'::jsonb,
  effective_date  date NOT NULL DEFAULT current_date,
  created_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES hr_employees (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX hr_employee_events_employee_idx ON hr_employee_events (employee_id, created_at DESC);

ALTER TABLE hr_departments     ENABLE ROW LEVEL SECURITY;
ALTER TABLE hr_departments     FORCE  ROW LEVEL SECURITY;
ALTER TABLE hr_positions       ENABLE ROW LEVEL SECURITY;
ALTER TABLE hr_positions       FORCE  ROW LEVEL SECURITY;
ALTER TABLE hr_employees       ENABLE ROW LEVEL SECURITY;
ALTER TABLE hr_employees       FORCE  ROW LEVEL SECURITY;
ALTER TABLE hr_employee_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE hr_employee_events FORCE  ROW LEVEL SECURITY;
CREATE POLICY hr_departments_tenant ON hr_departments FOR ALL
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
CREATE POLICY hr_positions_tenant ON hr_positions FOR ALL
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
CREATE POLICY hr_employees_tenant ON hr_employees FOR ALL
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
CREATE POLICY hr_employee_events_tenant ON hr_employee_events FOR ALL
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());

-- Departamentos e cargos são arquivados, não apagados; o histórico só recebe inserções.
GRANT SELECT, INSERT, UPDATE ON hr_departments, hr_positions, hr_employees TO sci_app;
GRANT SELECT, INSERT ON hr_employee_events TO sci_app;

-- Novas permissões para os tenants existentes (os novos recebem pelo catálogo do código):
-- administrador → todas as de RH; demais papéis de sistema → hr.access (a própria ficha e a equipe).
DO $$
DECLARE t record;
BEGIN
  -- RLS é forçado também para o dono: o modo superadmin libera a leitura de tenants.
  PERFORM set_config('app.platform_admin', 'on', true);
  FOR t IN SELECT id FROM tenants LOOP
    PERFORM set_config('app.tenant_id', t.id::text, true);
    UPDATE roles SET permissions = ARRAY(SELECT DISTINCT unnest(permissions ||
        ARRAY['hr.access','hr.employees.read','hr.employees.manage']))
      WHERE tenant_id = t.id AND system_key = 'tenant_admin';
    UPDATE roles SET permissions = ARRAY(SELECT DISTINCT unnest(permissions || ARRAY['hr.access']))
      WHERE tenant_id = t.id AND system_key IN ('manager','cs','analyst');
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
  PERFORM set_config('app.platform_admin', '', true);
END $$;
