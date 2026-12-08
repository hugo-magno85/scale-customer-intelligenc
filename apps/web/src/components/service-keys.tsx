"use client";

import {
  SERVICE_KEY_MCP_PRESET,
  SERVICE_KEY_PERMISSIONS,
  type CreatedServiceKey,
  type Permission,
  type ServiceKey,
} from "@sci/contracts";
import { useState, type FormEvent } from "react";
import { Button, Card, ErrorText, Input } from "@/components/ui";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import { useApi } from "@/lib/use-api";

const PERM_LABEL: Partial<Record<Permission, string>> = {
  "tenant.settings.read": "Ver configurações",
  "users.read": "Ver usuários",
  "customers.read": "Ver clientes e funil",
  "customers.manage": "Alterar clientes e negócios",
  "pipelines.manage": "Criar e configurar funis",
  "meetings.read": "Ver reuniões",
  "meetings.capture": "Capturar reuniões",
  "meetings.manage": "Gerenciar reuniões",
  "playbooks.read": "Ver playbooks",
  "playbooks.manage": "Gerenciar playbooks",
  "playbooks.approve": "Aprovar playbooks",
  "skill.configure": "Configurar skill",
  "analyses.read": "Ver análises e saúde",
  "action_plans.read": "Ver tarefas",
  "action_plans.manage": "Criar e alterar tarefas",
  "reports.read": "Ver relatórios e BI",
  "integrations.read": "Ver integrações",
  "crm.publish": "Enviar ao CRM",
  "crm.link.change": "Trocar vínculo do CRM",
  "audit.read": "Ver auditoria",
};

function status(k: ServiceKey) {
  if (k.revokedAt)
    return { text: `Revogada em ${new Date(k.revokedAt).toLocaleDateString("pt-BR")}`, cls: "text-risk" };
  if (k.expiresAt && new Date(k.expiresAt) < new Date()) return { text: "Expirada", cls: "text-attention" };
  return {
    text: `Ativa${k.expiresAt ? ` até ${new Date(k.expiresAt).toLocaleDateString("pt-BR")}` : ""}`,
    cls: "text-healthy",
  };
}

/**
 * Chaves de serviço do tenant para integrações servidor-a-servidor (ex.: MCP Server do Claude).
 * A chave aparece uma única vez; depois só o prefixo.
 */
export function ServiceKeysPanel() {
  const { can } = useSession();
  const keys = useApi<ServiceKey[]>(can("integrations.read") ? "/service-keys" : null);
  const [creating, setCreating] = useState(false);
  const [perms, setPerms] = useState<Set<Permission>>(
    () => new Set(SERVICE_KEY_MCP_PRESET.filter((p) => can(p))),
  );
  const [created, setCreated] = useState<CreatedServiceKey | null>(null);
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!can("integrations.read")) return null;
  const grantable = SERVICE_KEY_PERMISSIONS.filter((p) => can(p));

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      const r = await api<CreatedServiceKey>("/service-keys", {
        method: "POST",
        json: { name: f.get("name"), permissions: [...perms], expiresInDays: Number(f.get("days")) },
      });
      setCreated(r);
      setCopied(false);
      setCreating(false);
      setErr(null);
      await keys.reload();
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  }
  async function revoke(k: ServiceKey) {
    if (!window.confirm(`Revogar a chave "${k.name}"? As integrações que usam essa chave param na hora.`))
      return;
    try {
      await api(`/service-keys/${k.id}/revoke`, { method: "POST" });
      setErr(null);
    } catch (e2) {
      setErr((e2 as Error).message);
    }
    await keys.reload();
  }

  return (
    <section className="mt-10">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Chaves de serviço (API e Claude)</h2>
          <p className="text-sm text-ink-soft">
            Credencial para sistemas conectarem à plataforma em nome desta empresa, como o servidor MCP do
            Claude. Cada chamada informa o usuário que age; vale só o que a chave <b>e</b> o papel desse
            usuário permitem.
          </p>
        </div>
        {can("integrations.manage") && !creating && (
          <Button onClick={() => setCreating(true)}>Nova chave</Button>
        )}
      </div>
      {err && <ErrorText>{err}</ErrorText>}

      {created && (
        <Card className="mb-4 border-brand">
          <div className="font-semibold">Chave “{created.name}” criada</div>
          <p className="mt-1 text-sm text-ink-soft">
            Copie agora: ela não será exibida novamente. Guarde como segredo no servidor da integração (no
            MCP, em SYSTEM_API_KEY). Nunca envie por chat ou e-mail.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <code className="max-w-full break-all rounded-control border border-line bg-canvas px-3 py-2 text-xs">
              {created.key}
            </code>
            <Button
              variant="ghost"
              onClick={() => {
                void navigator.clipboard.writeText(created.key).then(() => setCopied(true));
              }}
            >
              {copied ? "Copiada" : "Copiar"}
            </Button>
            <Button variant="ghost" onClick={() => setCreated(null)}>
              Já guardei
            </Button>
          </div>
        </Card>
      )}

      {creating && (
        <Card className="mb-4">
          <form onSubmit={create} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Input
                label="Nome da chave"
                name="name"
                required
                maxLength={80}
                placeholder="Ex.: MCP do Claude"
              />
              <label className="block text-sm">
                <span className="mb-1 block font-medium">Validade</span>
                <select
                  name="days"
                  defaultValue="90"
                  className="w-full rounded-control border border-line px-3 py-2"
                >
                  <option value="30">30 dias</option>
                  <option value="90">90 dias</option>
                  <option value="180">180 dias</option>
                  <option value="365">1 ano</option>
                </select>
              </label>
            </div>
            <div>
              <div className="mb-2 text-sm font-medium">O que a chave pode fazer</div>
              <div className="grid gap-x-5 gap-y-1.5 sm:grid-cols-2 lg:grid-cols-3">
                {grantable.map((p) => (
                  <label key={p} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={perms.has(p)}
                      onChange={(e) =>
                        setPerms((cur) => {
                          const n = new Set(cur);
                          if (e.target.checked) n.add(p);
                          else n.delete(p);
                          return n;
                        })
                      }
                    />
                    {PERM_LABEL[p] ?? p}
                  </label>
                ))}
              </div>
              <p className="mt-2 text-xs text-ink-soft">
                Permissões administrativas (usuários, papéis, configurações e integrações) nunca vão numa
                chave.
              </p>
            </div>
            <div className="flex gap-2">
              <Button type="submit" disabled={perms.size === 0}>
                Criar chave
              </Button>
              <Button type="button" variant="ghost" onClick={() => setCreating(false)}>
                Cancelar
              </Button>
            </div>
          </form>
        </Card>
      )}

      {keys.data?.length === 0 && <p className="text-sm text-ink-soft">Nenhuma chave criada.</p>}
      <div className="space-y-2">
        {keys.data?.map((k) => {
          const st = status(k);
          return (
            <Card key={k.id} className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="font-medium">
                  {k.name} <code className="text-xs text-ink-soft">{k.keyPrefix}…</code>
                </div>
                <div className="text-xs text-ink-soft">
                  <span className={st.cls}>{st.text}</span>
                  {k.lastUsedAt
                    ? ` · último uso ${new Date(k.lastUsedAt).toLocaleString("pt-BR")}`
                    : " · nunca usada"}
                  {k.createdByName ? ` · criada por ${k.createdByName}` : ""}
                </div>
                <div className="mt-1 text-xs text-ink-soft">
                  {k.permissions.map((p) => PERM_LABEL[p as Permission] ?? p).join(" · ")}
                </div>
              </div>
              {can("integrations.manage") && !k.revokedAt && (
                <Button variant="ghost" onClick={() => void revoke(k)}>
                  Revogar
                </Button>
              )}
            </Card>
          );
        })}
      </div>
    </section>
  );
}
