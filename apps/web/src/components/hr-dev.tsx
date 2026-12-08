"use client";

import {
  ACTION_STATUS_LABELS,
  ACTION_STATUSES,
  DISC_FACTORS,
  DISC_LABELS,
  FEEDBACK_ROLE_LABELS,
  FEEDBACK_TYPE_LABELS,
  PLAN_STATUS_LABELS,
  type ActionStatus,
  type BehavioralProfile,
  type Competency,
  type DevelopmentPlan,
  type Employee,
  type EmployeeList,
  type Feedback,
} from "@sci/contracts";
import Link from "next/link";
import { CheckSquare, Plus, Send, Trash2 } from "lucide-react";
import { useState, type FormEvent, type ReactNode, type TextareaHTMLAttributes } from "react";
import { fmtDay, orNull, Select } from "@/components/hr";
import { Button, ErrorText, Input } from "@/components/ui";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";

/** Cores dos fatores (paleta clara do SCI). */
export const DISC_COLOR: Record<string, string> = {
  D: "#E5485D",
  I: "#F59E0B",
  S: "#00BF63",
  C: "#2B47FF",
};

export function Textarea({
  label,
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string }) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-medium text-ink">{label}</span>
      <textarea
        rows={3}
        className="w-full rounded-control border border-ink-soft/50 bg-white px-3 py-2 text-sm outline-none transition focus:border-ink focus:ring-2 focus:ring-brand/30"
        {...props}
      />
    </label>
  );
}

export function DiscBars({
  p,
  compact = false,
}: {
  p: Pick<BehavioralProfile, "d" | "i" | "s" | "c">;
  compact?: boolean;
}) {
  const v: Record<string, number> = { D: p.d, I: p.i, S: p.s, C: p.c };
  if (compact) {
    return (
      <div className="flex h-2.5 w-full min-w-[120px] overflow-hidden rounded-full bg-track" aria-hidden>
        {DISC_FACTORS.map((f) => (
          <span key={f} style={{ width: `${v[f]}%`, background: DISC_COLOR[f] }} />
        ))}
      </div>
    );
  }
  return (
    <ul className="space-y-2.5">
      {DISC_FACTORS.map((f) => (
        <li key={f}>
          <div className="mb-1 flex items-baseline justify-between text-sm">
            <span>
              <b style={{ color: DISC_COLOR[f] }}>{f}</b> · {DISC_LABELS[f].name}
              <span className="ml-1 text-xs text-ink-soft">({DISC_LABELS[f].summary})</span>
            </span>
            <span className="font-semibold tabular-nums">{v[f]}%</span>
          </div>
          <div className="h-2.5 overflow-hidden rounded-full bg-track">
            <div className="h-full rounded-full" style={{ width: `${v[f]}%`, background: DISC_COLOR[f] }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function Predominant({ value }: { value: string }) {
  return (
    <span className="inline-flex gap-0.5">
      {value.split("").map((f) => (
        <span
          key={f}
          className="inline-flex h-6 w-6 items-center justify-center rounded-md text-xs font-bold text-white"
          style={{ background: DISC_COLOR[f] }}
          title={DISC_LABELS[f as keyof typeof DISC_LABELS]?.name}
        >
          {f}
        </span>
      ))}
    </span>
  );
}

export function Progress({ pct }: { pct: number }) {
  const color = pct >= 100 ? "#00BF63" : pct >= 50 ? "#2B47FF" : "#F59E0B";
  return (
    <div className="flex items-center gap-2">
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-track">
        <div className="h-full rounded-full" style={{ width: `${pct}%`, background: color }} />
      </div>
      <span className="w-9 text-right text-xs font-semibold tabular-nums">{pct}%</span>
    </div>
  );
}

const ACTION_TONE: Record<ActionStatus, string> = {
  not_started: "bg-[#F1F4F9] text-[#475569]",
  in_progress: "bg-[#EEF1FF] text-[#111633]",
  done: "bg-[#E6F9EF] text-[#00502A]",
  cancelled: "bg-[#F1F4F9] text-[#94A3B8] line-through",
};
export function Pill({ className, children }: { className: string; children: ReactNode }) {
  return (
    <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${className}`}>
      {children}
    </span>
  );
}

/** Quem a pessoa logada pode desenvolver (gestor da cadeia ou RH com gestão de pessoas). */
export function developable(list: EmployeeList | null | undefined, manage: boolean): Employee[] {
  return (list?.items ?? []).filter(
    (e) => e.status !== "terminated" && (e.relation === "team" || (e.relation === "hr" && manage)),
  );
}

// =============================================================================
// PDI
// =============================================================================

export function PlanCard({
  plan,
  competencies,
  onChange,
  showEmployee = true,
}: {
  plan: DevelopmentPlan;
  competencies: Competency[];
  onChange: (p: DevelopmentPlan) => void;
  showEmployee?: boolean;
}) {
  const { can } = useSession();
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // A própria pessoa atualiza o andamento; o gestor ou o RH alteram tudo.
  const mine = !plan.canManage;

  async function run(fn: () => Promise<DevelopmentPlan>) {
    setBusy(true);
    try {
      onChange(await fn());
      setError(null);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function addAction(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const ok = await run(() =>
      api<DevelopmentPlan>(`/hr/development-plans/${plan.id}/actions`, {
        json: {
          competencyId: orNull(f.get("competencyId")),
          objective: f.get("objective"),
          action: f.get("action"),
          responsible: orNull(f.get("responsible")),
          successIndicator: orNull(f.get("successIndicator")),
          dueDate: orNull(f.get("dueDate")),
          createTask: f.get("createTask") === "on",
        },
      }),
    );
    if (ok) setAdding(false);
  }

  async function setStatus(actionId: string, status: ActionStatus, label: string) {
    if (!window.confirm(`Alterar a ação "${label}" para "${ACTION_STATUS_LABELS[status]}"?`)) return;
    await run(() =>
      api<DevelopmentPlan>(`/hr/development-actions/${actionId}`, { method: "PATCH", json: { status } }),
    );
  }

  async function setProgress(actionId: string, progressPct: number) {
    await run(() =>
      api<DevelopmentPlan>(`/hr/development-actions/${actionId}`, {
        method: "PATCH",
        json: {
          progressPct,
          status: progressPct >= 100 ? "done" : progressPct > 0 ? "in_progress" : "not_started",
        },
      }),
    );
  }

  async function setPlanStatus(status: DevelopmentPlan["status"]) {
    if (!window.confirm(`Marcar o PDI como "${PLAN_STATUS_LABELS[status]}"?`)) return;
    await run(() =>
      api<DevelopmentPlan>(`/hr/development-plans/${plan.id}`, { method: "PATCH", json: { status } }),
    );
  }

  return (
    <article className="rounded-2xl border border-line bg-white p-4 shadow-card">
      <header className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          {showEmployee && (
            <Link
              href={`/app/rh/colaboradores/${plan.employeeId}`}
              className="font-semibold hover:text-brand"
            >
              {plan.employeeName}
            </Link>
          )}
          <div className={showEmployee ? "text-xs text-ink-soft" : "font-semibold"}>
            {plan.title}
            {showEmployee && plan.departmentName ? ` · ${plan.departmentName}` : ""}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Pill
            className={
              plan.status === "active"
                ? "bg-[#EEF1FF] text-[#111633]"
                : plan.status === "completed"
                  ? "bg-[#E6F9EF] text-[#00502A]"
                  : "bg-[#F1F4F9] text-[#475569]"
            }
          >
            {PLAN_STATUS_LABELS[plan.status]}
          </Pill>
          {plan.canManage && plan.status === "active" && (
            <select
              aria-label="Encerrar PDI"
              value=""
              onChange={(e) =>
                e.target.value && void setPlanStatus(e.target.value as DevelopmentPlan["status"])
              }
              className="rounded-control border border-line bg-white px-2 py-1 text-xs"
            >
              <option value="">Encerrar…</option>
              <option value="completed">Concluir PDI</option>
              <option value="cancelled">Cancelar PDI</option>
            </select>
          )}
        </div>
      </header>
      <Progress pct={plan.progressPct} />
      {error && (
        <div className="mt-3">
          <ErrorText>{error}</ErrorText>
        </div>
      )}
      <ul className="mt-3 divide-y divide-line">
        {plan.actions.length === 0 && (
          <li className="py-3 text-sm text-ink-soft">Nenhuma ação cadastrada.</li>
        )}
        {plan.actions.map((a) => {
          const editable = plan.canManage || mine;
          return (
            <li key={a.id} className="py-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium">{a.action}</div>
                  <div className="mt-0.5 text-xs text-ink-soft">
                    {[
                      a.competencyName && `Competência: ${a.competencyName}`,
                      `Objetivo: ${a.objective}`,
                      a.successIndicator && `Indicador: ${a.successIndicator}`,
                      a.responsible && `Responsável: ${a.responsible}`,
                      a.dueDate && `Prazo: ${fmtDay(a.dueDate)}`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                  {a.task && (
                    <Link
                      href="/app/planos"
                      className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline"
                    >
                      <CheckSquare size={12} aria-hidden /> Tarefa no SCI:{" "}
                      {a.task.title === `PDI: ${a.action}`.slice(0, 300) ? "" : `${a.task.title} · `}
                      {
                        {
                          pending: "Pendente",
                          in_progress: "Em andamento",
                          done: "Concluída",
                          cancelled: "Cancelada",
                        }[a.task.status]
                      }
                    </Link>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <Pill className={ACTION_TONE[a.status]}>{ACTION_STATUS_LABELS[a.status]}</Pill>
                  {editable && plan.status === "active" && (
                    <select
                      aria-label={`Situação da ação ${a.action}`}
                      value={a.status}
                      disabled={busy}
                      onChange={(e) => void setStatus(a.id, e.target.value as ActionStatus, a.action)}
                      className="rounded-control border border-line bg-white px-2 py-1 text-xs"
                    >
                      {ACTION_STATUSES.filter((s) => plan.canManage || s !== "cancelled").map((s) => (
                        <option key={s} value={s}>
                          {ACTION_STATUS_LABELS[s]}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </div>
              <div className="mt-2 flex items-center gap-3">
                <div className="flex-1">
                  <Progress pct={a.progressPct} />
                </div>
                {editable && plan.status === "active" && a.status !== "done" && a.status !== "cancelled" && (
                  <select
                    aria-label={`Progresso da ação ${a.action}`}
                    value=""
                    disabled={busy}
                    onChange={(e) => e.target.value && void setProgress(a.id, Number(e.target.value))}
                    className="rounded-control border border-line bg-white px-2 py-1 text-xs"
                  >
                    <option value="">Atualizar %</option>
                    {[0, 10, 25, 40, 50, 60, 75, 90, 100].map((n) => (
                      <option key={n} value={n}>
                        {n}%
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {plan.canManage && plan.status === "active" && (
        <div className="mt-2">
          {!adding ? (
            <Button variant="ghost" onClick={() => setAdding(true)}>
              <Plus size={15} /> Ação
            </Button>
          ) : (
            <form onSubmit={addAction} className="grid gap-3 rounded-xl bg-canvas p-4 sm:grid-cols-2">
              <Input label="Ação" name="action" required maxLength={1000} />
              <Input label="Objetivo" name="objective" required maxLength={500} />
              <Select label="Competência" name="competencyId" defaultValue="">
                <option value="">Não vinculada</option>
                {competencies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
              <Input label="Prazo" name="dueDate" type="date" />
              <Input label="Indicador de sucesso" name="successIndicator" maxLength={500} />
              <Input label="Responsável (ex.: gestor direto)" name="responsible" maxLength={120} />
              <label className="flex items-center gap-2 text-sm sm:col-span-2">
                <input type="checkbox" name="createTask" defaultChecked={can("action_plans.read")} />
                Criar a tarefa no módulo Tarefas para a pessoa (uma tarefa por ação, sem duplicar)
              </label>
              <div className="flex gap-2 sm:col-span-2">
                <Button type="submit" disabled={busy}>
                  Salvar ação
                </Button>
                <Button type="button" variant="ghost" onClick={() => setAdding(false)}>
                  Cancelar
                </Button>
              </div>
            </form>
          )}
        </div>
      )}
    </article>
  );
}

// =============================================================================
// Feedback
// =============================================================================

const FB_TONE = {
  recognition: "bg-[#E6F9EF] text-[#00502A]",
  positive: "bg-[#EEF1FF] text-[#111633]",
  constructive: "bg-[#FFF4DE] text-[#6B4100]",
};

export function FeedbackItem({
  fb,
  onChange,
  showEmployee = true,
}: {
  fb: Feedback;
  onChange: () => void;
  showEmployee?: boolean;
}) {
  const [error, setError] = useState<string | null>(null);
  async function share() {
    if (
      !window.confirm(
        `Compartilhar este feedback com ${fb.employeeName}? Depois de compartilhado ele não pode ser editado nem excluído.`,
      )
    )
      return;
    try {
      await api(`/hr/feedbacks/${fb.id}/share`, { method: "POST" });
      onChange();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function remove() {
    if (!window.confirm("Excluir este rascunho de feedback?")) return;
    try {
      await api(`/hr/feedbacks/${fb.id}`, { method: "DELETE" });
      onChange();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Pill className={FB_TONE[fb.type]}>{FEEDBACK_TYPE_LABELS[fb.type]}</Pill>
        {fb.status === "draft" && <Pill className="bg-[#FFF4DE] text-[#6B4100]">Rascunho · só você vê</Pill>}
        {showEmployee && (
          <Link
            href={`/app/rh/colaboradores/${fb.employeeId}`}
            className="font-semibold text-ink hover:text-brand"
          >
            Para {fb.employeeName}
          </Link>
        )}
        <span className="text-ink-soft">
          {[
            `${FEEDBACK_ROLE_LABELS[fb.authorRole]}${fb.authorName ? ` (${fb.authorName})` : ""}`,
            fb.competencyName,
            fmtDay(fb.givenAt),
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </div>
      <p className="mt-1.5 text-sm">{fb.content}</p>
      {fb.agreedAction && <p className="mt-1 text-xs text-ink-soft">Combinado: {fb.agreedAction}</p>}
      {fb.mine && fb.status === "draft" && (
        <div className="mt-2 flex gap-2">
          <Button onClick={() => void share()} className="!px-3 !py-1.5 !text-sm">
            <Send size={14} /> Revisar e compartilhar
          </Button>
          <Button variant="ghost" onClick={() => void remove()} className="!px-3 !py-1.5 !text-sm">
            <Trash2 size={14} /> Excluir
          </Button>
        </div>
      )}
      {error && (
        <div className="mt-2">
          <ErrorText>{error}</ErrorText>
        </div>
      )}
    </li>
  );
}
