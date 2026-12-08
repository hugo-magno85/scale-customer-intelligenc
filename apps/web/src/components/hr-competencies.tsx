"use client";

import {
  COMPETENCY_TYPE_LABELS,
  COMPETENCY_TYPES,
  type Competency,
  type PositionCompetency,
} from "@sci/contracts";
import { Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Panel } from "@/components/bi";
import { orNull, Select } from "@/components/hr";
import { Button, Empty, ErrorText, Input } from "@/components/ui";
import { api } from "@/lib/api";
import { useApi } from "@/lib/use-api";

/** Catálogo de competências da empresa. */
export function CompetencyCatalog({ manage }: { manage: boolean }) {
  const list = useApi<Competency[]>("/hr/competencies");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      await api("/hr/competencies", {
        json: { name: f.get("name"), type: f.get("type"), description: orNull(f.get("description")) },
      });
      setCreating(false);
      setError(null);
      await list.reload();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <Panel
      className="mt-5"
      title="Competências"
      subtitle="Catálogo da empresa. Use nos cargos (nível esperado), nos PDIs, feedbacks e treinamentos."
      actions={
        manage && (
          <Button variant="ghost" onClick={() => setCreating((v) => !v)}>
            <Plus size={15} /> Competência
          </Button>
        )
      }
    >
      {creating && (
        <form onSubmit={create} className="mb-5 grid gap-3 rounded-xl bg-canvas p-4 sm:grid-cols-3">
          <Input label="Nome" name="name" required maxLength={80} />
          <Select label="Tipo" name="type" defaultValue="behavioral">
            {COMPETENCY_TYPES.map((t) => (
              <option key={t} value={t}>
                {COMPETENCY_TYPE_LABELS[t]}
              </option>
            ))}
          </Select>
          <Input label="Descrição" name="description" maxLength={1000} />
          <div>
            <Button type="submit">Salvar competência</Button>
          </div>
        </form>
      )}
      {error && (
        <div className="mb-3">
          <ErrorText>{error}</ErrorText>
        </div>
      )}
      {list.data?.length === 0 && <Empty title="Nenhuma competência cadastrada" />}
      <div className="grid gap-4 sm:grid-cols-2">
        {COMPETENCY_TYPES.map((t) => {
          const items = (list.data ?? []).filter((c) => c.type === t);
          if (!items.length) return null;
          return (
            <div key={t}>
              <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-soft">
                {COMPETENCY_TYPE_LABELS[t]}
              </h4>
              <ul className="flex flex-wrap gap-1.5">
                {items.map((c) => (
                  <li
                    key={c.id}
                    title={c.description ?? undefined}
                    className="rounded-full bg-canvas px-2.5 py-1 text-xs"
                  >
                    {c.name}
                    <span className="ml-1 text-ink-soft">· {c.positions} cargo(s)</span>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    </Panel>
  );
}

/** Competências esperadas de um cargo, com edição (substitui o conjunto inteiro). */
export function PositionCompetencies({ positionId, manage }: { positionId: string; manage: boolean }) {
  const current = useApi<PositionCompetency[]>(`/hr/positions/${positionId}/competencies`);
  const [editing, setEditing] = useState<Record<string, number> | null>(null);
  // O catálogo só é necessário na edição: carregar por cargo multiplicava as requisições da página.
  const catalog = useApi<Competency[]>(manage && editing ? "/hr/competencies" : null);
  const [error, setError] = useState<string | null>(null);

  function startEdit() {
    setEditing(Object.fromEntries((current.data ?? []).map((c) => [c.competencyId, c.expectedLevel])));
  }

  async function save() {
    if (!editing) return;
    if (!window.confirm("Salvar as competências esperadas deste cargo?")) return;
    try {
      await api(`/hr/positions/${positionId}/competencies`, {
        method: "PUT",
        json: {
          items: Object.entries(editing).map(([competencyId, expectedLevel]) => ({
            competencyId,
            expectedLevel,
          })),
        },
      });
      setEditing(null);
      setError(null);
      await current.reload();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  if (editing) {
    return (
      <div className="mt-2 rounded-xl bg-canvas p-3">
        {error && (
          <div className="mb-2">
            <ErrorText>{error}</ErrorText>
          </div>
        )}
        <ul className="grid gap-1.5 sm:grid-cols-2">
          {catalog.data?.map((c) => (
            <li key={c.id} className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                id={`pc-${positionId}-${c.id}`}
                checked={c.id in editing}
                onChange={(e) =>
                  setEditing((s) => {
                    const n = { ...s };
                    if (e.target.checked) n[c.id] = 3;
                    else delete n[c.id];
                    return n;
                  })
                }
              />
              <label htmlFor={`pc-${positionId}-${c.id}`} className="flex-1">
                {c.name}
              </label>
              {c.id in editing && (
                <select
                  aria-label={`Nível esperado de ${c.name}`}
                  value={editing[c.id]}
                  onChange={(e) => setEditing((s) => ({ ...s, [c.id]: Number(e.target.value) }))}
                  className="rounded border border-line bg-white px-1 py-0.5"
                >
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      Nível {n}
                    </option>
                  ))}
                </select>
              )}
            </li>
          ))}
        </ul>
        <div className="mt-3 flex gap-2">
          <Button onClick={() => void save()} className="!px-3 !py-1.5 !text-sm">
            Salvar
          </Button>
          <Button variant="ghost" onClick={() => setEditing(null)} className="!px-3 !py-1.5 !text-sm">
            Cancelar
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1">
      {current.data?.map((c) => (
        <span
          key={c.competencyId}
          className="rounded-full bg-[#EEF1FF] px-2 py-0.5 text-[11px] text-[#111633]"
        >
          {c.name} <b>{c.expectedLevel}</b>
        </span>
      ))}
      {current.data?.length === 0 && (
        <span className="text-[11px] text-ink-soft">Sem competências definidas</span>
      )}
      {manage && (
        <button onClick={startEdit} className="ml-1 text-[11px] font-medium text-brand hover:underline">
          Editar competências
        </button>
      )}
    </div>
  );
}
