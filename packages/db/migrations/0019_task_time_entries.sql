-- Cronômetro das tarefas: cada início/parada vira um registro de tempo, por pessoa.
-- Um cronômetro rodando por pessoa (iniciar outro para o anterior).
CREATE TABLE task_time_entries (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  task_id     uuid NOT NULL,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  started_at  timestamptz NOT NULL DEFAULT now(),
  ended_at    timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (ended_at IS NULL OR ended_at >= started_at),
  FOREIGN KEY (tenant_id, task_id) REFERENCES action_tasks (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX task_time_entries_task_idx ON task_time_entries (tenant_id, task_id);
CREATE UNIQUE INDEX task_time_entries_running_uq ON task_time_entries (tenant_id, user_id) WHERE ended_at IS NULL;

ALTER TABLE task_time_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE task_time_entries FORCE ROW LEVEL SECURITY;
CREATE POLICY task_time_entries_tenant ON task_time_entries FOR ALL
  USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
GRANT SELECT, INSERT ON task_time_entries TO sci_app;
GRANT UPDATE (ended_at) ON task_time_entries TO sci_app;
