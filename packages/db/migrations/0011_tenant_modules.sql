-- =====================================================================
-- 0011 — Módulos contratados por tenant: Scale Assistant (calls) e Customer Health Hub (carteira).
-- O cliente pode contratar um ou os dois. Tenants existentes ficam com os dois (comportamento atual).
-- Só o superadmin altera os módulos: o tenants_update deixa o admin do tenant atualizar a própria
-- linha, então um gatilho impede que ele libere um módulo por conta própria.
-- =====================================================================

ALTER TABLE tenants
  ADD COLUMN modules text[] NOT NULL DEFAULT ARRAY['assistant', 'hub']::text[];

ALTER TABLE tenants
  ADD CONSTRAINT tenants_modules_valid
  CHECK (cardinality(modules) >= 1 AND modules <@ ARRAY['assistant', 'hub']::text[]);

CREATE FUNCTION app.tenants_modules_guard() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.modules IS DISTINCT FROM OLD.modules AND NOT app.is_platform_admin() THEN
    RAISE EXCEPTION 'apenas o superadmin altera os módulos do tenant' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER tenants_modules_guard BEFORE UPDATE OF modules ON tenants
  FOR EACH ROW EXECUTE FUNCTION app.tenants_modules_guard();
