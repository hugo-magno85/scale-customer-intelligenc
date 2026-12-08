"use client";

import type { ActionTask, TaskStatus, TaskTimer } from "@sci/contracts";
import Link from "next/link";
import { Columns3, List, Pause, Play, Timer } from "lucide-react";
import { useEffect, useState, type DragEvent, type FormEvent } from "react";
import { Button, Card, Empty, ErrorText, Input, PageHeader } from "@/components/ui";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import { useApi } from "@/lib/use-api";

const STATUS: Record<TaskStatus, string> = {
  pending: "Pendente",
  in_progress: "Em andamento",
  done: "Concluído",
  overdue: "Atrasado",
  cancelled: "Cancelado",
};
const PRIORITY = { high: "Alta", medium: "Média", low: "Baixa" } as const;
const PRIORITY_TONE = {
  high: "bg-[#FDECEE] text-[#7A0F20]",
  medium: "bg-[#FFF4DE] text-[#6B4100]",
  low: "bg-[#F1F4F9] text-[#475569]",
} as const;

/** Colunas do quadro. Atrasada fica em "A fazer", destacada em vermelho. */
const COLUMNS = [
  {
    key: "pending",
    label: "A fazer",
    color: "#2B47FF",
    has: (s: TaskStatus) => s === "pending" || s === "overdue",
  },
  {
    key: "in_progress",
    label: "Em andamento",
    color: "#F59E0B",
    has: (s: TaskStatus) => s === "in_progress",
  },
  { key: "done", label: "Concluídas", color: "#00BF63", has: (s: TaskStatus) => s === "done" },
] as const;

const VIEW_KEY = "sci.tarefas.view";

/** "1h 05min", "12min", "40s". */
function fmtDuration(total: number) {
  const s = Math.max(0, Math.floor(total));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h) return `${h}h ${String(m).padStart(2, "0")}min`;
  if (m) return `${m}min`;
  return `${s}s`;
}

function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

/** Tempo total exibido: o registrado + o trecho do cronômetro que está rodando agora. */
function elapsed(t: ActionTask, now: number, loadedAt: number) {
  return t.trackedSeconds + (t.runningSince ? (now - loadedAt) / 1000 : 0);
}

function TimerButton({
  task,
  canTime,
  onToggle,
  now,
  loadedAt,
}: {
  task: ActionTask;
  canTime: boolean;
  onToggle: (t: ActionTask) => void;
  now: number;
  loadedAt: number;
}) {
  const running = !!task.runningSince;
  const secs = elapsed(task, now, loadedAt);
  const closed = task.status === "done" || task.status === "cancelled";
  return (
    <span className="inline-flex items-center gap-1.5">
      {canTime && !closed && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            onToggle(task);
          }}
          aria-label={
            running ? `Pausar o cronômetro de ${task.title}` : `Iniciar o cronômetro de ${task.title}`
          }
          title={running ? "Pausar cronômetro" : "Iniciar cronômetro"}
          className={`inline-flex h-7 w-7 items-center justify-center rounded-full transition ${
            running
              ? "bg-[#E5485D] text-white hover:bg-[#c93a4d]"
              : "bg-[#E6F9EF] text-[#00502A] hover:bg-[#c9f0dc]"
          }`}
        >
          {running ? <Pause size={13} /> : <Play size={13} />}
        </button>
      )}
      {(secs > 0 || running) && (
        <span
          className={`text-xs tabular-nums ${running ? "font-semibold text-[#E5485D]" : "text-ink-soft"}`}
          title="Tempo registrado no cronômetro"
        >
          {fmtDuration(secs)}
        </span>
      )}
    </span>
  );
}

export default function TasksPage() {
  const { can, user } = useSession();
  const [filter, setFilter] = useState<TaskStatus | "">("");
  // Quem não lidera (sem leitura de usuários) começa vendo só as suas; pode desmarcar para ver as da equipe.
  // null = ainda no padrão, decidido depois que a sessão carrega.
  const [mineChoice, setMine] = useState<boolean | null>(null);
  const mine = mineChoice ?? (!!user && !can("users.read"));
  const [view, setView] = useState<"list" | "kanban">("list");
  const params = new URLSearchParams();
  if (filter) params.set("status", filter);
  if (mine && user) params.set("ownerUserId", user.id);
  const { data, error, reload } = useApi<ActionTask[]>(`/tasks${params.size ? `?${params}` : ""}`);
  const timer = useApi<TaskTimer | null>("/tasks/timer");
  const [err, setErr] = useState<string | null>(null);
  const [loadedAt, setLoadedAt] = useState(() => Date.now());
  const [dragging, setDragging] = useState<string | null>(null);
  const manage = can("action_plans.manage");
  const anyRunning = !!timer.data || !!data?.some((t) => t.runningSince);
  const now = useNow(anyRunning);

  useEffect(() => {
    try {
      const v = localStorage.getItem(VIEW_KEY);
      if (v === "kanban" || v === "list") setView(v);
    } catch {
      /* sem armazenamento local: fica a lista */
    }
  }, []);
  useEffect(() => setLoadedAt(Date.now()), [data]);

  function choose(v: "list" | "kanban") {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* ignora */
    }
  }

  async function refresh() {
    await Promise.all([reload(), timer.reload()]);
  }

  async function setStatus(id: string, status: string) {
    try {
      await api(`/tasks/${id}`, { method: "PATCH", json: { status } });
      setErr(null);
      await refresh();
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  async function toggleTimer(t: ActionTask) {
    try {
      await api(`/tasks/${t.id}/timer/${t.runningSince ? "stop" : "start"}`, { method: "POST" });
      setErr(null);
      await refresh();
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    try {
      await api("/tasks", {
        method: "POST",
        json: { title: f.get("title"), dueDate: f.get("due") || null, priority: f.get("priority") },
      });
      form.reset();
      await reload();
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  }

  function onDrop(e: DragEvent<HTMLDivElement>, column: string) {
    e.preventDefault();
    const id = e.dataTransfer.getData("text/plain") || dragging;
    setDragging(null);
    const t = data?.find((x) => x.id === id);
    if (!t) return;
    const current = t.status === "overdue" ? "pending" : t.status;
    if (current !== column) void setStatus(t.id, column);
  }

  const canTime = (t: ActionTask) => manage || t.ownerUserId === user?.id;
  const list = data ?? [];

  return (
    <>
      <PageHeader
        title="Tarefas"
        subtitle="Tarefas das análises das reuniões, do PDI e da equipe. Use o cronômetro para registrar o tempo de cada uma."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div
              className="flex rounded-control border border-line bg-white p-0.5"
              role="group"
              aria-label="Visualização"
            >
              <button
                onClick={() => choose("list")}
                aria-pressed={view === "list"}
                className={`inline-flex items-center gap-1.5 rounded-[6px] px-3 py-1.5 text-sm ${view === "list" ? "bg-ink text-white" : "text-ink"}`}
              >
                <List size={15} /> Lista
              </button>
              <button
                onClick={() => choose("kanban")}
                aria-pressed={view === "kanban"}
                className={`inline-flex items-center gap-1.5 rounded-[6px] px-3 py-1.5 text-sm ${view === "kanban" ? "bg-ink text-white" : "text-ink"}`}
              >
                <Columns3 size={15} /> Kanban
              </button>
            </div>
            <label className="inline-flex items-center gap-1.5 rounded-control border border-line bg-white px-3 py-2 text-sm">
              <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} />
              Só as minhas
            </label>
            <select
              className="rounded-control border border-line bg-white px-3 py-2 text-sm"
              value={filter}
              onChange={(e) => setFilter(e.target.value as TaskStatus | "")}
              aria-label="Filtrar status"
            >
              <option value="">Todas</option>
              {Object.entries(STATUS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </div>
        }
      />
      {timer.data && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-[#F7C4CB] bg-[#FDECEE] px-4 py-3 text-sm text-[#7A0F20]">
          <Timer size={18} className="animate-pulse" aria-hidden />
          <span>
            Cronômetro rodando em <b>{timer.data.taskTitle}</b> há{" "}
            <b className="tabular-nums">
              {fmtDuration((now - new Date(timer.data.startedAt).getTime()) / 1000)}
            </b>
          </span>
          <Button
            className="ml-auto !px-3 !py-1.5 !text-sm"
            onClick={async () => {
              try {
                await api(`/tasks/${timer.data!.taskId}/timer/stop`, { method: "POST" });
                await refresh();
              } catch (e) {
                setErr((e as Error).message);
              }
            }}
          >
            <Pause size={14} /> Pausar
          </Button>
        </div>
      )}
      {(error || err) && (
        <div className="mb-4">
          <ErrorText>{error ?? err}</ErrorText>
        </div>
      )}
      {manage && (
        <Card className="mb-4">
          <form onSubmit={create} className="grid gap-3 sm:grid-cols-4">
            <div className="sm:col-span-2">
              <Input label="Nova tarefa" name="title" required minLength={2} />
            </div>
            <Input label="Prazo" name="due" type="date" />
            <label className="block text-sm">
              <span className="mb-1 block font-medium">Prioridade</span>
              <select
                name="priority"
                defaultValue="medium"
                className="w-full rounded-control border border-line px-3 py-2"
              >
                <option value="high">Alta</option>
                <option value="medium">Média</option>
                <option value="low">Baixa</option>
              </select>
            </label>
            <div>
              <Button type="submit">Adicionar</Button>
            </div>
          </form>
        </Card>
      )}
      {data?.length === 0 && <Empty title="Nenhuma tarefa neste filtro" />}

      {view === "kanban" && list.length > 0 && (
        <div className="grid gap-4 lg:grid-cols-3" aria-label="Quadro de tarefas">
          {COLUMNS.map((col) => {
            const items = list.filter((t) => col.has(t.status));
            const secs = items.reduce((s, t) => s + elapsed(t, now, loadedAt), 0);
            return (
              <div
                key={col.key}
                data-column={col.key}
                onDragOver={(e) => manage && e.preventDefault()}
                onDrop={(e) => onDrop(e, col.key)}
                className={`flex min-h-[200px] flex-col rounded-2xl bg-white/70 p-3 shadow-[inset_0_0_0_1px_rgba(16,24,64,.08)] ${
                  dragging ? "ring-2 ring-brand/20" : ""
                }`}
              >
                <div className="mb-3 flex items-center gap-2 px-1">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ background: col.color }} />
                  <h3 className="text-sm font-semibold">{col.label}</h3>
                  <span className="rounded-full bg-track px-2 text-xs">{items.length}</span>
                  {secs > 0 && (
                    <span
                      className="ml-auto text-xs tabular-nums text-ink-soft"
                      title="Tempo registrado na coluna"
                    >
                      {fmtDuration(secs)}
                    </span>
                  )}
                </div>
                <div className="flex flex-col gap-2">
                  {items.length === 0 && (
                    <p className="rounded-xl border border-dashed border-line px-3 py-6 text-center text-xs text-ink-soft">
                      {manage ? "Arraste tarefas para cá" : "Nenhuma tarefa"}
                    </p>
                  )}
                  {items.map((t) => (
                    <article
                      key={t.id}
                      draggable={manage}
                      onDragStart={(e) => {
                        e.dataTransfer.setData("text/plain", t.id);
                        setDragging(t.id);
                      }}
                      onDragEnd={() => setDragging(null)}
                      aria-label={t.title}
                      className={`rounded-xl border bg-white p-3 shadow-card ${manage ? "cursor-grab active:cursor-grabbing" : ""} ${
                        t.status === "overdue" ? "border-[#F7C4CB]" : "border-line"
                      } ${t.runningSince ? "ring-2 ring-[#E5485D]/40" : ""}`}
                    >
                      <div className="text-sm font-medium leading-snug">{t.title}</div>
                      <div className="mt-1 text-xs text-ink-soft">
                        {[t.customerName, t.responsibleParty === "customer" ? "Cliente" : t.ownerName]
                          .filter(Boolean)
                          .join(" · ")}
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${PRIORITY_TONE[t.priority]}`}
                        >
                          {PRIORITY[t.priority]}
                        </span>
                        {t.dueDate && (
                          <span
                            className={`text-[11px] tabular-nums ${t.status === "overdue" ? "font-semibold text-risk" : "text-ink-soft"}`}
                          >
                            {t.status === "overdue" ? "Atrasada · " : ""}
                            {new Date(t.dueDate + "T00:00:00").toLocaleDateString("pt-BR")}
                          </span>
                        )}
                        <span className="ml-auto">
                          <TimerButton
                            task={t}
                            canTime={canTime(t)}
                            onToggle={(x) => void toggleTimer(x)}
                            now={now}
                            loadedAt={loadedAt}
                          />
                        </span>
                      </div>
                      {manage && (
                        <label className="sr-only">
                          Mover {t.title}
                          <select
                            value={t.status === "overdue" ? "pending" : t.status}
                            onChange={(e) => void setStatus(t.id, e.target.value)}
                          >
                            <option value="pending">A fazer</option>
                            <option value="in_progress">Em andamento</option>
                            <option value="done">Concluída</option>
                            <option value="cancelled">Cancelada</option>
                          </select>
                        </label>
                      )}
                    </article>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {view === "kanban" && list.some((t) => t.status === "cancelled") && (
        <p className="mt-3 text-xs text-ink-soft">
          Tarefas canceladas não aparecem no quadro; veja-as na lista.
        </p>
      )}

      {view === "list" && list.length > 0 && (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead className="border-b border-line text-left text-xs uppercase tracking-wide text-ink-soft">
              <tr>
                <th className="px-5 py-3">Tarefa</th>
                <th className="px-5 py-3">Cliente</th>
                <th className="px-5 py-3">Responsável</th>
                <th className="px-5 py-3">Prazo</th>
                <th className="px-5 py-3">Prioridade</th>
                <th className="px-5 py-3">Tempo</th>
                <th className="px-5 py-3">Status</th>
              </tr>
            </thead>
            <tbody>
              {list.map((t) => (
                <tr
                  key={t.id}
                  className={`border-b border-line align-top last:border-0 ${t.runningSince ? "bg-[#FDECEE]/50" : ""}`}
                >
                  <td className="px-5 py-3">
                    <div className="font-medium">{t.title}</div>
                    {t.recommendation && <div className="text-xs text-ink-soft">{t.recommendation}</div>}
                    {t.evidence[0] && (
                      <div className="mt-1 text-xs italic text-ink-soft">“{t.evidence[0].text}”</div>
                    )}
                    {t.meetingId && (
                      <Link href={`/app/calls/${t.meetingId}`} className="text-xs text-brand">
                        reunião
                      </Link>
                    )}
                  </td>
                  <td className="px-5 py-3">{t.customerName ?? "—"}</td>
                  <td className="px-5 py-3">
                    {t.responsibleParty === "customer" ? "Cliente" : (t.ownerName ?? "—")}
                  </td>
                  <td
                    className={`px-5 py-3 tabular-nums ${t.status === "overdue" ? "font-medium text-risk" : ""}`}
                  >
                    {t.dueDate ? new Date(t.dueDate + "T00:00:00").toLocaleDateString("pt-BR") : "—"}
                  </td>
                  <td className="px-5 py-3">{PRIORITY[t.priority]}</td>
                  <td className="whitespace-nowrap px-5 py-3">
                    <TimerButton
                      task={t}
                      canTime={canTime(t)}
                      onToggle={(x) => void toggleTimer(x)}
                      now={now}
                      loadedAt={loadedAt}
                    />
                  </td>
                  <td className="px-5 py-3">
                    {manage ? (
                      <select
                        className="rounded-control border border-line px-2 py-1"
                        value={t.status === "overdue" ? "pending" : t.status}
                        onChange={(e) => void setStatus(t.id, e.target.value)}
                        aria-label="Status da tarefa"
                      >
                        <option value="pending">{t.status === "overdue" ? "Atrasado" : "Pendente"}</option>
                        <option value="in_progress">Em andamento</option>
                        <option value="done">Concluído</option>
                        <option value="cancelled">Cancelado</option>
                      </select>
                    ) : (
                      STATUS[t.status]
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}
