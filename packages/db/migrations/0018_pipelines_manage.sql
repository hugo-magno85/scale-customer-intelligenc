-- Criar funis e configurar etapas passa a exigir "pipelines.manage" (administrador e gestor).
-- Quem só tem "customers.manage" (ex.: Customer Success) continua criando e movendo negócios,
-- mas não cria funil nem altera etapas.
DO $$
DECLARE t record;
BEGIN
  PERFORM set_config('app.platform_admin', 'on', true);
  FOR t IN SELECT id FROM tenants LOOP
    PERFORM set_config('app.tenant_id', t.id::text, true);
    UPDATE roles SET permissions = ARRAY(SELECT DISTINCT unnest(permissions || ARRAY['pipelines.manage']))
      WHERE tenant_id = t.id AND system_key IN ('tenant_admin', 'manager');
  END LOOP;
  PERFORM set_config('app.tenant_id', '', true);
  PERFORM set_config('app.platform_admin', '', true);
END $$;
