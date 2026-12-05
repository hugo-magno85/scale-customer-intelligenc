-- =====================================================================
-- 0014 — Chaves de serviço por empresa (tenant): credencial de longa duração para
-- integrações servidor-a-servidor (ex.: MCP Server do Claude). Só o hash é guardado.
-- A chave fixa o tenant; a requisição informa o usuário que age (x-acting-user-id),
-- que precisa ser membro ativo do tenant; as permissões efetivas são a interseção
-- entre as permissões da chave e as do papel desse usuário.
-- =====================================================================

CREATE TABLE service_keys (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name          text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  key_prefix    text NOT NULL CHECK (length(key_prefix) BETWEEN 8 AND 24),
  key_hash      text NOT NULL UNIQUE,
  permissions   text[] NOT NULL DEFAULT '{}',
  expires_at    timestamptz,
  last_used_at  timestamptz,
  revoked_at    timestamptz,
  revoked_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  created_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
CREATE INDEX service_keys_tenant_idx ON service_keys (tenant_id, created_at DESC);
CREATE TRIGGER service_keys_touch BEFORE UPDATE ON service_keys FOR EACH ROW EXECUTE FUNCTION app.touch_updated_at();

-- A chave e o tenant nunca mudam depois de criados (só revogação/uso).
CREATE OR REPLACE FUNCTION app.service_keys_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.tenant_id <> OLD.tenant_id OR NEW.key_hash <> OLD.key_hash OR NEW.permissions <> OLD.permissions THEN
    RAISE EXCEPTION 'chave de serviço é imutável (revogue e crie outra)';
  END IF;
  IF OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at THEN
    RAISE EXCEPTION 'chave revogada não pode ser reativada';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER service_keys_guard BEFORE UPDATE ON service_keys FOR EACH ROW EXECUTE FUNCTION app.service_keys_immutable();

-- RLS habilitado (não forçado) para a função SECURITY DEFINER resolver a chave sem contexto de tenant,
-- como em crm_event_hooks. O papel da aplicação só enxerga as chaves do tenant do contexto.
ALTER TABLE service_keys ENABLE ROW LEVEL SECURITY;
CREATE POLICY service_keys_tenant ON service_keys FOR ALL
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT, UPDATE ON service_keys TO sci_app;

-- Resolve a chave (ativa e não expirada) sem contexto de tenant e registra o último uso
-- (no máximo uma vez por minuto). O usuário que age e o status do tenant são conferidos
-- pela API já dentro do contexto do tenant da chave (RLS normal).
CREATE OR REPLACE FUNCTION app.auth_service_key(p_key_hash text)
RETURNS TABLE (key_id uuid, tenant_id uuid, permissions text[])
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE k service_keys%ROWTYPE;
BEGIN
  SELECT sk.* INTO k FROM service_keys sk
   WHERE sk.key_hash = p_key_hash
     AND sk.revoked_at IS NULL
     AND (sk.expires_at IS NULL OR sk.expires_at > now());
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE service_keys SET last_used_at = now()
   WHERE id = k.id AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute');
  RETURN QUERY SELECT k.id, k.tenant_id, k.permissions;
END $$;
REVOKE ALL ON FUNCTION app.auth_service_key(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.auth_service_key(text) TO sci_app;
