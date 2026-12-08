"use client";

import {
  NINEBOX_DISCLAIMER,
  NINEBOX_LABELS,
  nineBoxBand,
  nineBoxSuggestion,
  REVIEW_STATUS_LABELS,
  type EmployeePerformance,
  type Goal,
  type NineBoxPlacement,
  type ReviewStatus,
} from "@sci/contracts";
import Link from "next/link";
import { useState } from "react";
import { Panel } from "@/components/bi";
import { Empty, ErrorText } from "@/components/ui";
import { api } from "@/lib/api";

export const fmtScore = (v: number | null) => (v === null ? "—" : v.toFixed(1).replace(".", ","));

export function ScoreBadge({ value, label }: { value: number | null; label?: string }) {
  const tone =
    value === null
      ? "bg-[#F1F4F9] text-[#64748B]"
      : value >= 4
        ? "bg-[#E6F9EF] text-[#00502A]"
        : value >= 3
          ? "bg-[#EEF1FF] text-[#111633]"
          : "bg-[#FDECEE] text-[#7A0F20]";
  return (
    <span
      className={`inline-flex items-baseline gap-1 rounded-lg px-2 py-0.5 text-sm font-semibold tabular-nums ${tone}`}
    >
      {fmtScore(value)}
      {label && <span className="text-[10px] font-medium opacity-80">{label}</span>}
    </span>
  );
}

const REVIEW_TONE: Record<ReviewStatus, string> = {
  pending: "bg-[#F1F4F9] text-[#475569]",
  self_done: "bg-[#FFF4DE] text-[#6B4100]",
  completed: "bg-[#E6F9EF] text-[#00502A]",
};
export function ReviewPill({ status }: { status: ReviewStatus }) {
  return (
    <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${REVIEW_TONE[status]}`}>
      {REVIEW_STATUS_LABELS[status]}
    </span>
  );
}

export function attainmentColor(p: number | null) {
  if (p === null) return "#94A3B8";
  return p >= 100 ? "#00BF63" : p >= 70 ? "#F59E0B" : "#E5485D";
}

export function Attainment({ pct }: { pct: number | null }) {
  const color = attainmentColor(pct);
  return (
    <div className="flex items-center gap-2">
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-track">
        <div
          className="h-full rounded-full"
          style={{ width: `${Math.min(100, pct ?? 0)}%`, background: color }}
        />
      </div>
      <span className="w-11 text-right text-xs font-semibold tabular-nums" style={{ color }}>
        {pct === null ? "—" : `${pct}%`}
      </span>
    </div>
  );
}

const fmtNum = (v: number | null) =>
  v === null ? "—" : v.toLocaleString("pt-BR", { maximumFractionDigits: 2 });

/** Linha de meta com atualização do realizado (pede confirmação). */
export function GoalRow({
  goal,
  onSaved,
  showEmployee,
}: {
  goal: Goal;
  onSaved: () => void;
  showEmployee: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(goal.actual === null ? "" : String(goal.actual).replace(".", ","));
  const [error, setError] = useState<string | null>(null);
  async function save() {
    const n = value.trim() === "" ? null : Number(value.replace(/\./g, "").replace(",", "."));
    if (n !== null && (Number.isNaN(n) || n < 0)) return setError("Informe um número válido.");
    if (
      !window.confirm(
        `Registrar o realizado de "${goal.indicator}" como ${n === null ? "vazio" : fmtNum(n)}?`,
      )
    )
      return;
    try {
      await api(`/hr/goals/${goal.id}`, { method: "PATCH", json: { actual: n } });
      setEditing(false);
      setError(null);
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <tr className="border-b border-line align-middle last:border-0">
      {showEmployee && (
        <td className="py-2.5 pr-4">
          <Link href={`/app/rh/colaboradores/${goal.employeeId}`} className="font-medium hover:text-brand">
            {goal.employeeName}
          </Link>
          <div className="text-xs text-ink-soft">{goal.departmentName ?? "—"}</div>
        </td>
      )}
      <td className="py-2.5 pr-4">
        <div className="font-medium">{goal.indicator}</div>
        <div className="text-xs text-ink-soft">{goal.period}</div>
      </td>
      <td className="py-2.5 pr-4 text-right tabular-nums">{fmtNum(goal.target)}</td>
      <td className="py-2.5 pr-4 text-right tabular-nums">
        {editing ? (
          <span className="inline-flex items-center gap-1">
            <input
              aria-label={`Realizado de ${goal.indicator}`}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              inputMode="decimal"
              className="w-24 rounded border border-line px-2 py-1 text-right text-sm"
            />
            <button onClick={() => void save()} className="text-xs font-semibold text-brand">
              Salvar
            </button>
            <button onClick={() => setEditing(false)} className="text-xs text-ink-soft">
              Cancelar
            </button>
          </span>
        ) : (
          <>
            {fmtNum(goal.actual)}
            {goal.canUpdateActual && (
              <button
                onClick={() => setEditing(true)}
                className="ml-2 text-xs font-medium text-brand hover:underline"
              >
                Atualizar
              </button>
            )}
          </>
        )}
        {error && (
          <div className="mt-1 text-left">
            <ErrorText>{error}</ErrorText>
          </div>
        )}
      </td>
      <td className="w-48 py-2.5">
        <Attainment pct={goal.attainmentPct} />
      </td>
    </tr>
  );
}

/** Seção "Desempenho" da ficha: avaliações, metas e 9Box (quando quem consulta pode ver). */
export function PerformanceSection({ perf, self }: { perf: EmployeePerformance | null; self: boolean }) {
  if (!perf) return null;
  const last = perf.reviews[0] ?? null;
  return (
    <div className="mt-5 grid gap-5 lg:grid-cols-3">
      <Panel
        title="Avaliação de desempenho"
        subtitle={last ? last.cycleName : "Nenhum ciclo ainda"}
        actions={
          <Link href="/app/rh/avaliacao" className="text-sm font-medium hover:underline">
            Abrir
          </Link>
        }
      >
        {!last ? (
          <Empty title="Sem avaliação registrada" />
        ) : (
          <div className="space-y-3 text-sm">
            <ReviewPill status={last.status} />
            <div className="flex flex-wrap gap-2">
              <ScoreBadge value={last.selfScore} label="auto" />
              <ScoreBadge value={last.managerScore} label="gestor" />
            </div>
            {last.highlightCompetency && (
              <div>
                <span className="text-ink-soft">Destaque:</span> {last.highlightCompetency}
              </div>
            )}
            {last.developCompetency && (
              <div>
                <span className="text-ink-soft">Desenvolver:</span> {last.developCompetency}
              </div>
            )}
            {last.summary && <p className="text-ink-soft">{last.summary}</p>}
            {last.status !== "completed" && self && (
              <p className="text-xs text-ink-soft">
                A nota do gestor aparece quando a avaliação for concluída.
              </p>
            )}
            {perf.reviews.length > 1 && (
              <p className="text-xs text-ink-soft">{perf.reviews.length - 1} ciclo(s) anterior(es).</p>
            )}
          </div>
        )}
      </Panel>
      <Panel
        title="Metas"
        subtitle={`${perf.goals.length} ativa(s)`}
        actions={
          <Link href="/app/rh/metas" className="text-sm font-medium hover:underline">
            Abrir
          </Link>
        }
      >
        {perf.goals.length === 0 ? (
          <Empty title="Sem metas ativas" />
        ) : (
          <ul className="space-y-3 text-sm">
            {perf.goals.map((g) => (
              <li key={g.id}>
                <div className="mb-1 flex justify-between gap-2">
                  <span className="min-w-0 truncate">{g.indicator}</span>
                  <span className="shrink-0 text-xs text-ink-soft">{g.period}</span>
                </div>
                <Attainment pct={g.attainmentPct} />
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <Panel
        title="Matriz 9Box"
        actions={
          !self && (
            <Link href="/app/rh/9box" className="text-sm font-medium hover:underline">
              Abrir
            </Link>
          )
        }
      >
        {self ? (
          <Empty title="Visão da liderança">
            A 9Box apoia conversas de desenvolvimento entre gestor e RH. Acompanhe a sua avaliação e o seu
            PDI.
          </Empty>
        ) : !perf.ninebox ? (
          <Empty title="Ainda sem posição" />
        ) : (
          <NineBoxMini p={perf.ninebox} />
        )}
      </Panel>
    </div>
  );
}

function NineBoxMini({ p }: { p: NineBoxPlacement }) {
  const perf = nineBoxBand(p.performance);
  const pot = nineBoxBand(p.potential);
  return (
    <div className="space-y-2 text-sm">
      <div className="text-base font-semibold">{NINEBOX_LABELS[`${perf}-${pot}`]}</div>
      <div className="flex flex-wrap gap-2">
        <ScoreBadge value={p.performance} label="desempenho" />
        <ScoreBadge value={p.potential} label="potencial" />
      </div>
      <p className="text-ink-soft">{nineBoxSuggestion(p.performance, p.potential)}</p>
      {p.notes && <p className="text-xs text-ink-soft">{p.notes}</p>}
      <p className="text-[11px] text-ink-soft">{NINEBOX_DISCLAIMER}</p>
    </div>
  );
}
