"use client";

import {
  NINEBOX_BAND_LABELS,
  NINEBOX_DISCLAIMER,
  NINEBOX_LABELS,
  nineBoxBand,
  nineBoxSuggestion,
  type NineBoxBand,
  type NineBoxBoard,
  type NineBoxPlacement,
} from "@sci/contracts";
import Link from "next/link";
import { Info, X } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Panel } from "@/components/bi";
import { fmtDay, orNull } from "@/components/hr";
import { Textarea } from "@/components/hr-dev";
import { fmtScore, ScoreBadge } from "@/components/hr-perf";
import { Button, Empty, ErrorText, Input, PageHeader } from "@/components/ui";
import { api } from "@/lib/api";
import { useApi } from "@/lib/use-api";

const BANDS: NineBoxBand[] = ["low", "medium", "high"];
/** Cor de cada quadrante: diagonal de cima à direita é verde; embaixo à esquerda, vermelho. */
function cellTone(perf: NineBoxBand, pot: NineBoxBand) {
  const score = BANDS.indexOf(perf) + BANDS.indexOf(pot);
  return score >= 4
    ? { bg: "#E6F9EF", ring: "#B8EDD0", ink: "#00502A" }
    : score === 3
      ? { bg: "#EEF1FF", ring: "#D3DAFF", ink: "#111633" }
      : score === 2
        ? { bg: "#F6F7FB", ring: "#DDE3EC", ink: "#1E293B" }
        : score === 1
          ? { bg: "#FFF4DE", ring: "#FBDDA0", ink: "#6B4100" }
          : { bg: "#FDECEE", ring: "#F7C4CB", ink: "#7A0F20" };
}

function PlaceForm({
  employeeId,
  employeeName,
  performance,
  potential,
  onSaved,
  onCancel,
}: {
  employeeId: string;
  employeeName: string;
  performance: number | null;
  potential: number | null;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const perf = Number(String(f.get("performance")).replace(",", "."));
    const pot = Number(String(f.get("potential")).replace(",", "."));
    const q = NINEBOX_LABELS[`${nineBoxBand(perf)}-${nineBoxBand(pot)}`];
    if (
      !window.confirm(
        `Posicionar ${employeeName} em "${q}" (desempenho ${fmtScore(perf)}, potencial ${fmtScore(pot)})?`,
      )
    )
      return;
    try {
      await api("/hr/ninebox", {
        json: { employeeId, performance: perf, potential: pot, notes: orNull(f.get("notes")) },
      });
      setError(null);
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <form onSubmit={submit} className="grid gap-3 rounded-xl bg-canvas p-3 sm:grid-cols-2">
      <Input
        label="Desempenho (1 a 5)"
        name="performance"
        type="number"
        min={1}
        max={5}
        step={0.1}
        required
        defaultValue={performance ?? undefined}
      />
      <Input
        label="Potencial (1 a 5)"
        name="potential"
        type="number"
        min={1}
        max={5}
        step={0.1}
        required
        defaultValue={potential ?? undefined}
      />
      <div className="sm:col-span-2">
        <Textarea label="Justificativa (fatos observados)" name="notes" maxLength={2000} rows={2} />
      </div>
      <div className="flex gap-2 sm:col-span-2">
        <Button type="submit">Salvar posição</Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancelar
        </Button>
      </div>
      {error && (
        <div className="sm:col-span-2">
          <ErrorText>{error}</ErrorText>
        </div>
      )}
    </form>
  );
}

export default function NineBoxPage() {
  const board = useApi<NineBoxBoard>("/hr/ninebox");
  const [dept, setDept] = useState("");
  const [selected, setSelected] = useState<NineBoxPlacement | null>(null);
  const [editing, setEditing] = useState(false);
  const [placing, setPlacing] = useState<string | null>(null);

  const all = board.data?.placements ?? [];
  const depts = [...new Set(all.map((p) => p.departmentName).filter((d): d is string => !!d))].sort();
  const list = dept ? all.filter((p) => p.departmentName === dept) : all;
  const cell = (perf: NineBoxBand, pot: NineBoxBand) =>
    list.filter((p) => nineBoxBand(p.performance) === perf && nineBoxBand(p.potential) === pot);
  const nothing = board.data && all.length === 0 && board.data.unplaced.length === 0;

  async function reload() {
    await board.reload();
  }

  return (
    <>
      <PageHeader
        title="Matriz 9Box"
        subtitle="Desempenho × potencial da equipe, para calibragem entre líderes e definição de desenvolvimento."
        actions={
          depts.length > 1 && (
            <select
              aria-label="Departamento"
              value={dept}
              onChange={(e) => setDept(e.target.value)}
              className="rounded-control border border-line bg-white px-2.5 py-2 text-sm"
            >
              <option value="">Todos os departamentos</option>
              {depts.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          )
        }
      />
      <div className="mb-5 flex gap-2 rounded-xl border border-[#D3DAFF] bg-[#EEF1FF] px-4 py-3 text-sm text-[#111633]">
        <Info size={18} className="mt-0.5 shrink-0" aria-hidden />
        <p>{NINEBOX_DISCLAIMER}</p>
      </div>
      {board.error && <ErrorText>{board.error}</ErrorText>}
      {nothing && (
        <Empty title="A 9Box é usada pela liderança">
          Ela mostra a equipe de quem é gestor. Você acompanha o seu desenvolvimento em{" "}
          <Link href="/app/rh/avaliacao" className="font-medium text-brand">
            Avaliação
          </Link>
          ,{" "}
          <Link href="/app/rh/metas" className="font-medium text-brand">
            Metas
          </Link>{" "}
          e{" "}
          <Link href="/app/rh/pdi" className="font-medium text-brand">
            PDI
          </Link>
          .
        </Empty>
      )}

      {all.length > 0 && (
        <div className="grid gap-5 xl:grid-cols-[1fr_340px]">
          <div className="flex gap-3">
            <div className="flex w-6 items-center justify-center">
              <span className="-rotate-90 whitespace-nowrap text-xs font-semibold uppercase tracking-[0.14em] text-ink-soft">
                Potencial →
              </span>
            </div>
            <div className="flex-1">
              <div className="grid grid-cols-3 gap-2" role="grid" aria-label="Matriz 9Box">
                {[...BANDS].reverse().map((pot) =>
                  BANDS.map((perf) => {
                    const people = cell(perf, pot);
                    const t = cellTone(perf, pot);
                    return (
                      <div
                        key={`${perf}-${pot}`}
                        role="gridcell"
                        aria-label={`${NINEBOX_LABELS[`${perf}-${pot}`]}: ${people.length} pessoa(s)`}
                        className="flex min-h-[150px] flex-col rounded-2xl p-3"
                        style={{ background: t.bg, boxShadow: `inset 0 0 0 1px ${t.ring}` }}
                      >
                        <div className="mb-2 flex items-start justify-between gap-2" style={{ color: t.ink }}>
                          <div>
                            <div className="text-[13px] font-bold leading-tight">
                              {NINEBOX_LABELS[`${perf}-${pot}`]}
                            </div>
                            <div className="text-[10px] opacity-80">
                              Desemp. {NINEBOX_BAND_LABELS[perf].toLowerCase()} · Pot.{" "}
                              {NINEBOX_BAND_LABELS[pot].toLowerCase()}
                            </div>
                          </div>
                          <span className="font-[Inter_Tight,Inter,sans-serif] text-2xl font-bold leading-none">
                            {people.length}
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {people.slice(0, 14).map((p) => (
                            <button
                              key={p.id}
                              onClick={() => {
                                setSelected(p);
                                setEditing(false);
                              }}
                              className={`rounded-full bg-white/90 px-2 py-0.5 text-[11px] shadow-sm hover:bg-white ${selected?.id === p.id ? "ring-2 ring-ink" : ""}`}
                            >
                              {p.employeeName.split(" ")[0]} {p.employeeName.split(" ").slice(-1)[0]?.[0]}.
                            </button>
                          ))}
                          {people.length > 14 && (
                            <span className="px-1 text-[11px]" style={{ color: t.ink }}>
                              +{people.length - 14}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  }),
                )}
              </div>
              <div className="mt-2 text-center text-xs font-semibold uppercase tracking-[0.14em] text-ink-soft">
                Desempenho →
              </div>
            </div>
          </div>

          <div className="space-y-5">
            {selected ? (
              <Panel
                title={
                  <Link href={`/app/rh/colaboradores/${selected.employeeId}`} className="hover:text-brand">
                    {selected.employeeName}
                  </Link>
                }
                subtitle={[selected.positionTitle, selected.departmentName].filter(Boolean).join(" · ")}
                actions={
                  <button
                    onClick={() => setSelected(null)}
                    aria-label="Fechar"
                    className="text-ink-soft hover:text-ink"
                  >
                    <X size={16} />
                  </button>
                }
              >
                <div className="mb-3 flex gap-3 text-sm">
                  <span className="flex items-center gap-1.5">
                    Desempenho <ScoreBadge value={selected.performance} />
                  </span>
                  <span className="flex items-center gap-1.5">
                    Potencial <ScoreBadge value={selected.potential} />
                  </span>
                </div>
                <div className="rounded-lg bg-canvas px-3 py-2 text-sm">
                  <b>
                    {
                      NINEBOX_LABELS[
                        `${nineBoxBand(selected.performance)}-${nineBoxBand(selected.potential)}`
                      ]
                    }
                  </b>
                  <div className="text-xs text-ink-soft">
                    Encaminhamento sugerido: {nineBoxSuggestion(selected.performance, selected.potential)}
                  </div>
                </div>
                {selected.notes && <p className="mt-3 text-sm">{selected.notes}</p>}
                <p className="mt-3 text-xs text-ink-soft">
                  {selected.source === "imported"
                    ? "Importado da base"
                    : `Posicionado por ${selected.placedByName ?? "—"}`}{" "}
                  em {fmtDay(selected.placedAt)}
                </p>
                {selected.canPlace && !editing && (
                  <Button variant="ghost" className="mt-3" onClick={() => setEditing(true)}>
                    Reposicionar
                  </Button>
                )}
                {editing && (
                  <div className="mt-3">
                    <PlaceForm
                      employeeId={selected.employeeId}
                      employeeName={selected.employeeName}
                      performance={selected.performance}
                      potential={selected.potential}
                      onCancel={() => setEditing(false)}
                      onSaved={() => {
                        setEditing(false);
                        setSelected(null);
                        void reload();
                      }}
                    />
                  </div>
                )}
              </Panel>
            ) : (
              <Panel title="Distribuição" subtitle={`${list.length} pessoa(s) posicionada(s)`}>
                <ul className="space-y-1.5 text-sm">
                  {[...BANDS].reverse().flatMap((pot) =>
                    [...BANDS].reverse().map((perf) => {
                      const n = cell(perf, pot).length;
                      return (
                        <li key={`${perf}-${pot}`} className="flex items-center justify-between">
                          <span>{NINEBOX_LABELS[`${perf}-${pot}`]}</span>
                          <span className="tabular-nums text-ink-soft">
                            {n} · {list.length ? Math.round((n / list.length) * 100) : 0}%
                          </span>
                        </li>
                      );
                    }),
                  )}
                </ul>
                <p className="mt-3 text-xs text-ink-soft">
                  Clique em um nome para ver a posição e reposicionar.
                </p>
              </Panel>
            )}
          </div>
        </div>
      )}

      {(board.data?.unplaced.length ?? 0) > 0 && (
        <Panel
          className="mt-5"
          title="Ainda sem posição"
          subtitle="O desempenho vem preenchido com a última nota do gestor, quando houver. O potencial é avaliação da liderança."
        >
          <ul className="divide-y divide-line">
            {board.data!.unplaced.map((u) => (
              <li key={u.employeeId} className="py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span>
                    {u.employeeName}
                    {u.lastManagerScore !== null && (
                      <span className="ml-2 text-xs text-ink-soft">
                        última nota do gestor {fmtScore(u.lastManagerScore)}
                      </span>
                    )}
                  </span>
                  <Button
                    variant="ghost"
                    className="!px-3 !py-1 !text-sm"
                    onClick={() => setPlacing(placing === u.employeeId ? null : u.employeeId)}
                  >
                    Posicionar
                  </Button>
                </div>
                {placing === u.employeeId && (
                  <div className="mt-2">
                    <PlaceForm
                      employeeId={u.employeeId}
                      employeeName={u.employeeName}
                      performance={u.lastManagerScore}
                      potential={null}
                      onCancel={() => setPlacing(null)}
                      onSaved={() => {
                        setPlacing(null);
                        void reload();
                      }}
                    />
                  </div>
                )}
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </>
  );
}
