"use client";

import { MODULE_INFO, MODULES, type Module, type Tenant } from "@sci/contracts";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { Button, Card, ErrorText, Input, PageHeader } from "@/components/ui";
import { api } from "@/lib/api";

function ModuleChecks({
  value,
  onChange,
  name,
}: {
  value: Module[];
  onChange: (v: Module[]) => void;
  name: string;
}) {
  return (
    <div className="flex flex-wrap gap-3">
      {MODULES.map((m) => (
        <label key={m} className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            name={name}
            className="h-4 w-4 accent-brand"
            checked={value.includes(m)}
            onChange={(e) =>
              onChange(
                e.target.checked
                  ? MODULES.filter((x) => x === m || value.includes(x))
                  : value.filter((x) => x !== m),
              )
            }
          />
          {MODULE_INFO[m].label}
        </label>
      ))}
    </div>
  );
}

function TenantRow({ t, onSaved }: { t: Tenant; onSaved: (t: Tenant) => void }) {
  const [mods, setMods] = useState<Module[]>(t.modules);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const dirty = mods.join() !== t.modules.join();
  async function save() {
    setBusy(true);
    setErr(null);
    try {
      onSaved(
        await api<Tenant>(`/platform/tenants/${t.id}/modules`, {
          method: "PATCH",
          tenant: false,
          json: { modules: mods },
        }),
      );
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
      <div className="min-w-0">
        <div className="font-medium">{t.name}</div>
        <div className="text-xs text-ink-soft">
          {t.slug} · {t.status === "active" ? "ativo" : "suspenso"}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <ModuleChecks name={`mod-${t.id}`} value={mods} onChange={setMods} />
        <Button
          type="button"
          variant="ghost"
          disabled={!dirty || busy || mods.length === 0}
          onClick={() => void save()}
        >
          {busy ? "Salvando…" : "Salvar módulos"}
        </Button>
      </div>
      {mods.length === 0 && <p className="w-full text-xs text-risk">Escolha ao menos um módulo.</p>}
      {err && (
        <div className="w-full">
          <ErrorText>{err}</ErrorText>
        </div>
      )}
    </li>
  );
}

export default function PlatformPage() {
  const [tenants, setTenants] = useState<Tenant[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [newMods, setNewMods] = useState<Module[]>([...MODULES]);
  const load = () =>
    api<Tenant[]>("/platform/tenants", { tenant: false })
      .then(setTenants)
      .catch((e: Error) => setErr(e.message));
  useEffect(() => {
    void load();
  }, []);

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    if (newMods.length === 0) {
      setErr("Escolha ao menos um módulo para o tenant.");
      return;
    }
    try {
      await api("/platform/tenants", {
        method: "POST",
        tenant: false,
        json: {
          name: f.get("name"),
          slug: f.get("slug"),
          modules: newMods,
          admin: { name: f.get("adminName"), email: f.get("adminEmail"), password: f.get("adminPassword") },
        },
      });
      form.reset();
      setNewMods([...MODULES]);
      setErr(null);
      await load();
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  }

  return (
    <main className="mx-auto max-w-5xl px-4 py-8">
      <Link href="/app/inicio" className="text-sm text-ink-soft hover:text-ink">
        ← Voltar
      </Link>
      <PageHeader
        title="Superadmin · Tenants"
        subtitle="Administração global da Academia Scale. Cada tenant contrata o Scale Assistant, o Customer Health Hub ou os dois."
      />
      {err && <ErrorText>{err}</ErrorText>}
      <Card className="mb-6">
        <form onSubmit={create} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Input label="Empresa" name="name" required />
          <Input label="Identificador (slug)" name="slug" pattern="[a-z0-9]+(-[a-z0-9]+)*" required />
          <fieldset className="text-sm">
            <legend className="mb-1 font-medium text-ink">Módulos contratados</legend>
            <ModuleChecks name="modules" value={newMods} onChange={setNewMods} />
          </fieldset>
          <Input label="Nome do administrador" name="adminName" required />
          <Input label="E-mail do administrador" name="adminEmail" type="email" required />
          <Input label="Senha inicial" name="adminPassword" type="password" minLength={12} required />
          <div>
            <Button type="submit">Criar tenant</Button>
          </div>
        </form>
      </Card>
      <Card className="p-0">
        <ul className="divide-y divide-line text-sm">
          {tenants?.map((t) => (
            <TenantRow
              key={t.id}
              t={t}
              onSaved={(u) => setTenants((ts) => ts?.map((x) => (x.id === u.id ? u : x)) ?? null)}
            />
          ))}
        </ul>
      </Card>
    </main>
  );
}
