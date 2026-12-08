"use client";

import type { Department, Position } from "@sci/contracts";
import { Archive, Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Panel } from "@/components/bi";
import { orNull, Select } from "@/components/hr";
import { CompetencyCatalog, PositionCompetencies } from "@/components/hr-competencies";
import { Button, Empty, ErrorText, Input, PageHeader } from "@/components/ui";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import { useApi } from "@/lib/use-api";

export default function CargosPage() {
  const { can } = useSession();
  const manage = can("hr.employees.manage");
  const depts = useApi<Department[]>("/hr/departments");
  const positions = useApi<Position[]>("/hr/positions");
  const [newDept, setNewDept] = useState(false);
  const [newPos, setNewPos] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(fn: () => Promise<unknown>) {
    try {
      await fn();
      setError(null);
      await Promise.all([depts.reload(), positions.reload()]);
      return true;
    } catch (err) {
      setError((err as Error).message);
      return false;
    }
  }

  async function createDept(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const ok = await run(() =>
      api("/hr/departments", {
        json: {
          name: f.get("name"),
          description: orNull(f.get("description")),
          parentId: orNull(f.get("parentId")),
        },
      }),
    );
    if (ok) setNewDept(false);
  }

  async function createPos(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const ok = await run(() =>
      api("/hr/positions", {
        json: {
          title: f.get("title"),
          level: orNull(f.get("level")),
          departmentId: orNull(f.get("departmentId")),
          description: orNull(f.get("description")),
          responsibilities: orNull(f.get("responsibilities")),
        },
      }),
    );
    if (ok) setNewPos(false);
  }

  async function archiveDept(d: Department) {
    if (!window.confirm(`Arquivar o departamento "${d.name}"? Ele deixa de aparecer nas listas.`)) return;
    await run(() =>
      api(`/hr/departments/${d.id}`, {
        method: "PUT",
        json: { name: d.name, description: d.description, parentId: d.parentId, archived: true },
      }),
    );
  }

  async function archivePos(p: Position) {
    if (!window.confirm(`Arquivar o cargo "${p.title}"? Ele deixa de aparecer nas listas.`)) return;
    await run(() =>
      api(`/hr/positions/${p.id}`, {
        method: "PUT",
        json: {
          title: p.title,
          level: p.level,
          departmentId: p.departmentId,
          description: p.description,
          responsibilities: p.responsibilities,
          archived: true,
        },
      }),
    );
  }

  const deptName = (id: string | null) => depts.data?.find((d) => d.id === id)?.name;

  return (
    <>
      <PageHeader
        title="Cargos e Competências"
        subtitle="Estrutura da empresa: departamentos, cargos e as competências esperadas em cada cargo (nível de 1 a 5)."
      />
      {error && (
        <div className="mb-4">
          <ErrorText>{error}</ErrorText>
        </div>
      )}
      <div className="grid gap-5 lg:grid-cols-2">
        <Panel
          title="Departamentos"
          actions={
            manage && (
              <Button variant="ghost" onClick={() => setNewDept((v) => !v)}>
                <Plus size={15} /> Departamento
              </Button>
            )
          }
        >
          {newDept && (
            <form onSubmit={createDept} className="mb-5 grid gap-3 rounded-xl bg-canvas p-4">
              <Input label="Nome" name="name" required maxLength={120} />
              <Select label="Departamento superior" name="parentId" defaultValue="">
                <option value="">Nenhum</option>
                {depts.data?.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </Select>
              <Input label="Descrição" name="description" maxLength={1000} />
              <div>
                <Button type="submit">Salvar departamento</Button>
              </div>
            </form>
          )}
          {depts.data?.length === 0 && <Empty title="Nenhum departamento cadastrado" />}
          <ul className="divide-y divide-line">
            {depts.data?.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <div className="text-sm font-medium">{d.name}</div>
                  <div className="text-xs text-ink-soft">
                    {[
                      d.parentId ? `dentro de ${deptName(d.parentId) ?? "—"}` : null,
                      `${d.activeEmployees} pessoa(s)`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                </div>
                {manage && (
                  <button
                    onClick={() => void archiveDept(d)}
                    className="text-ink-soft hover:text-ink"
                    aria-label={`Arquivar ${d.name}`}
                    title="Arquivar"
                  >
                    <Archive size={15} />
                  </button>
                )}
              </li>
            ))}
          </ul>
        </Panel>

        <Panel
          title="Cargos"
          actions={
            manage && (
              <Button variant="ghost" onClick={() => setNewPos((v) => !v)}>
                <Plus size={15} /> Cargo
              </Button>
            )
          }
        >
          {newPos && (
            <form onSubmit={createPos} className="mb-5 grid gap-3 rounded-xl bg-canvas p-4 sm:grid-cols-2">
              <Input label="Cargo" name="title" required maxLength={120} />
              <Input label="Nível (ex.: Júnior, Pleno)" name="level" maxLength={60} />
              <Select label="Departamento" name="departmentId" defaultValue="">
                <option value="">Não definido</option>
                {depts.data?.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </Select>
              <Input label="Descrição" name="description" maxLength={2000} />
              <label className="block text-sm sm:col-span-2">
                <span className="mb-1 block font-medium text-ink">Responsabilidades</span>
                <textarea
                  name="responsibilities"
                  maxLength={4000}
                  rows={3}
                  className="w-full rounded-control border border-ink-soft/50 bg-white px-3 py-2 text-sm outline-none focus:border-ink focus:ring-2 focus:ring-brand/30"
                />
              </label>
              <div>
                <Button type="submit">Salvar cargo</Button>
              </div>
            </form>
          )}
          {positions.data?.length === 0 && <Empty title="Nenhum cargo cadastrado" />}
          <ul className="divide-y divide-line">
            {positions.data?.map((p) => (
              <li key={p.id} className="flex items-start justify-between gap-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium">
                    {p.title}
                    {p.level && <span className="font-normal text-ink-soft"> · {p.level}</span>}
                  </div>
                  <div className="text-xs text-ink-soft">
                    {[p.departmentName, `${p.activeEmployees} pessoa(s)`].filter(Boolean).join(" · ")}
                  </div>
                  {p.responsibilities && (
                    <p className="mt-1 line-clamp-2 text-xs text-ink-soft">{p.responsibilities}</p>
                  )}
                  <PositionCompetencies positionId={p.id} manage={manage} />
                </div>
                {manage && (
                  <button
                    onClick={() => void archivePos(p)}
                    className="mt-0.5 text-ink-soft hover:text-ink"
                    aria-label={`Arquivar ${p.title}`}
                    title="Arquivar"
                  >
                    <Archive size={15} />
                  </button>
                )}
              </li>
            ))}
          </ul>
        </Panel>
      </div>
      <CompetencyCatalog manage={manage} />
    </>
  );
}
