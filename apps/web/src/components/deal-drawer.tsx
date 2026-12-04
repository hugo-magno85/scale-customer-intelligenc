"use client";

import {
  INDICATOR_LABELS,
  MEETING_TYPE_LABELS,
  type ActionTask,
  type ChurnSignal,
  type DealDetail,
  type ExpansionOpportunity,
  type HealthSnapshot,
  type Meeting,
  type Pipeline,
  type TenantMember,
} from "@sci/contracts";
import {
  Archive,
  ArchiveRestore,
  BookOpen,
  Building2,
  CheckCircle2,
  Circle,
  ExternalLink,
  Lightbulb,
  ListChecks,
  MessageSquare,
  Phone,
  ShieldAlert,
  Sparkles,
  TrendingDown,
  TrendingUp,
  X,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Button, ErrorText, Input } from "@/components/ui";
import { api, formatBRL } from "@/lib/api";
import { useSession } from "@/lib/session";
import { useApi } from "@/lib/use-api";

const STATUS = { open: "Em andamento", won: "Ganho", lost: "Perdido" } as const;
const FIELDS: Record<string, string> = {
  title: "título",
  customerId: "cliente",
  ownerUserId: "responsável",
  amountCents: "valor",
  expectedCloseDate: "previsão de fechamento",
  description: "descrição",
};
const TONE = {
  healthy: {
    label: "Saudável",
    color: "#00A957",
    ink: "#00562C",
    bg: "linear-gradient(145deg,#F0FCF5,#D4F5E3)",
  },
  attention: {
    label: "Atenção",
    color: "#E09B00",
    ink: "#6B4700",
    bg: "linear-gradient(145deg,#FFFBEB,#FFEFB8)",
  },
  high_risk: {
    label: "Em risco",
    color: "#E5324F",
    ink: "#8C1027",
    bg: "linear-gradient(145deg,#FFF3F5,#FFDDE3)",
  },
  none: {
    label: "Sem análise",
    color: "#64748B",
    ink: "#334155",
    bg: "linear-gradient(145deg,#F8FAFC,#EEF1F8)",
  },
} as const;
const TASK_STATUS: Record<ActionTask["status"], string> = {
  pending: "Pendente",
  in_progress: "Em andamento",
  done: "Concluída",
  overdue: "Atrasada",
  cancelled: "Cancelada",
};
const PRIORITY = { high: "Alta", medium: "Média", low: "Baixa" } as const;
const SEVERITY = { critical: "Crítico", high: "Alto", medium: "Médio", low: "Baixo" } as const;
const MEETING_STATUS: Record<Meeting["status"], string> = {
  preparing: "Preparando",
  live: "Ao vivo",
  ended: "Encerrada",
  analyzed: "Analisada",
};
const ten = (v: number) => (Math.round(v) / 10).toLocaleString("pt-BR", { minimumFractionDigits: 1 });
const day = (v: string) => new Date(v.length === 10 ? `${v}T12:00:00` : v).toLocaleDateString("pt-BR");

type Tab = "overview" | "tasks" | "calls" | "risks" | "opps" | "talk";

/** Ficha do negócio: cabeçalho com a etapa, saúde do cliente e abas com tarefas, calls, riscos e oportunidades. */
export function DealDrawer({
  dealId,
  pipeline,
  members,
  canManage,
  onClose,
  onChanged,
}: {
  dealId: string;
  pipeline: Pipeline;
  members: TenantMember[] | null;
  canManage: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { can } = useSession();
  const [deal, setDeal] = useState<DealDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("overview");

  const cid = deal?.customerId ?? null;
  const health = useApi<{ current: HealthSnapshot | null; history: HealthSnapshot[] }>(
    cid && can("analyses.read") ? `/customers/${cid}/health` : null,
  );
  const tasks = useApi<ActionTask[]>(cid && can("action_plans.read") ? `/tasks?customerId=${cid}` : null);
  const meetings = useApi<Meeting[]>(
    cid && can("meetings.read") ? `/meetings?customerId=${cid}&limit=100` : null,
  );
  const risks = useApi<ChurnSignal[]>(
    cid && can("analyses.read") ? `/churn-signals?customerId=${cid}` : null,
  );
  const opps = useApi<ExpansionOpportunity[]>(
    cid && can("analyses.read") ? `/opportunities?customerId=${cid}` : null,
  );

  const load = async () => {
    try {
      setDeal(await api<DealDetail>(`/deals/${dealId}`));
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  useEffect(() => {
    void load();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [dealId]);

  async function run(fn: () => Promise<unknown>) {
    setErr(null);
    try {
      await fn();
      await load();
      onChanged();
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  const mirrored = deal?.source === "bitrix24";
  const canEdit = canManage && !mirrored;
  const stage = pipeline.stages.find((s) => s.id === deal?.stageId);
  const openTasks = (tasks.data ?? []).filter((t) => t.status !== "done" && t.status !== "cancelled");
  const openRisks = (risks.data ?? []).filter((r) => r.status !== "resolved");
  const openOpps = (opps.data ?? []).filter((o) => o.status === "open" || o.status === "qualified");

  const tabs: { key: Tab; label: string; icon: ReactNode; count?: number; show: boolean }[] = [
    { key: "overview", label: "Visão geral", icon: <Sparkles size={14} />, show: true },
    {
      key: "tasks",
      label: "Tarefas",
      icon: <ListChecks size={14} />,
      count: openTasks.length,
      show: can("action_plans.read"),
    },
    {
      key: "calls",
      label: "Calls e playbooks",
      icon: <Phone size={14} />,
      count: meetings.data?.length,
      show: can("meetings.read"),
    },
    {
      key: "risks",
      label: "Riscos",
      icon: <ShieldAlert size={14} />,
      count: openRisks.length,
      show: can("analyses.read"),
    },
    {
      key: "opps",
      label: "Oportunidades",
      icon: <Lightbulb size={14} />,
      count: openOpps.length,
      show: can("analyses.read"),
    },
    { key: "talk", label: "Conversa e histórico", icon: <MessageSquare size={14} />, show: true },
  ];

  return (
    <div className="fixed inset-0 z-40 bg-ink/25" onClick={onClose}>
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={deal ? `Negócio ${deal.title}` : "Negócio"}
        className="absolute inset-y-0 right-0 flex w-full flex-col bg-canvas shadow-2xl md:w-[82vw] md:max-w-[1320px]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabeçalho */}
        <header className="shrink-0 border-b border-line bg-white px-4 py-3 sm:px-6">
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="truncate text-[19px] font-semibold tracking-tight">
                  {deal?.title ?? "Carregando…"}
                </h2>
                {deal && (
                  <span
                    className={`badge ${deal.status === "won" ? "badge-healthy" : deal.status === "lost" ? "badge-risk" : "badge-neutral"}`}
                  >
                    {STATUS[deal.status]}
                  </span>
                )}
                {deal?.archived && <span className="badge badge-neutral">Arquivado</span>}
                {mirrored && <span className="badge badge-neutral">Bitrix24</span>}
              </div>
              {deal && (
                <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-ink-soft">
                  <Link
                    href={`/app/carteira/${deal.customerId}`}
                    className="flex items-center gap-1.5 font-medium text-ink underline-offset-2 hover:underline"
                  >
                    <Building2 size={14} aria-hidden /> {deal.customerName}
                  </Link>
                  {stage && (
                    <span className="flex items-center gap-1.5">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ background: stage.color }}
                        aria-hidden
                      />
                      {pipeline.name} · {stage.name}
                    </span>
                  )}
                  <span className="font-semibold tabular-nums text-ink">
                    {deal.amountCents != null ? formatBRL(deal.amountCents) : "Sem valor"}
                  </span>
                  <span>{deal.ownerName ?? "Sem responsável"}</span>
                  {deal.expectedCloseDate && <span>Fechamento {day(deal.expectedCloseDate)}</span>}
                </div>
              )}
              {deal && stage && (
                <div className="mt-3 flex gap-1" aria-label="Progresso no funil">
                  {pipeline.stages
                    .filter((s) => s.kind === "open" || s.id === deal.stageId)
                    .map((s) => (
                      <span
                        key={s.id}
                        title={s.name}
                        className="h-1.5 flex-1 rounded-full"
                        style={{
                          background:
                            s.position <= stage.position
                              ? stage.kind === "lost"
                                ? "#E5324F"
                                : stage.kind === "won"
                                  ? "#00A957"
                                  : "#2B47FF"
                              : "#E5E8EF",
                        }}
                      />
                    ))}
                </div>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {deal?.externalUrl && (
                <a
                  href={deal.externalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-control px-2 py-1.5 text-xs font-medium hover:bg-track"
                >
                  Abrir no Bitrix24 <ExternalLink size={12} aria-hidden />
                </a>
              )}
              {deal && canEdit && (
                <Button
                  variant="ghost"
                  onClick={() =>
                    void run(async () => {
                      await api(`/deals/${dealId}/archive`, { json: { archived: !deal.archived } });
                      if (!deal.archived) onClose();
                    })
                  }
                >
                  {deal.archived ? <ArchiveRestore size={15} /> : <Archive size={15} />}
                  {deal.archived ? "Restaurar" : "Arquivar"}
                </Button>
              )}
              <button
                onClick={onClose}
                aria-label="Fechar (Esc)"
                className="rounded-control p-1.5 hover:bg-track"
              >
                <X size={18} />
              </button>
            </div>
          </div>
        </header>

        {err && (
          <div className="px-6 pt-3">
            <ErrorText>{err}</ErrorText>
          </div>
        )}

        {/* Corpo */}
        {deal && (
          <div className="grid min-h-0 flex-1 overflow-y-auto lg:grid-cols-[minmax(340px,5fr)_7fr] lg:overflow-hidden">
            <div className="space-y-4 overflow-y-auto border-line p-4 sm:p-5 lg:border-r">
              <HealthPanel deal={deal} snapshot={health.data?.current ?? null} />
              <DealForm
                deal={deal}
                pipeline={pipeline}
                members={members}
                canEdit={canEdit}
                mirrored={mirrored}
                onMove={(stageId) =>
                  void run(() =>
                    api(`/deals/${dealId}/move`, { json: { stageId, position: Date.now() / 1000 } }),
                  )
                }
                onSave={(json) => void run(() => api(`/deals/${dealId}`, { method: "PATCH", json }))}
              />
            </div>
            <div className="flex min-h-0 flex-col p-4 sm:p-5">
              <nav
                className="mb-4 flex flex-wrap gap-1 rounded-control bg-white p-1 shadow-sm"
                role="tablist"
              >
                {tabs
                  .filter((t) => t.show)
                  .map((t) => (
                    <button
                      key={t.key}
                      role="tab"
                      aria-selected={tab === t.key}
                      onClick={() => setTab(t.key)}
                      className={`flex items-center gap-1.5 rounded-control px-3 py-1.5 text-[13px] font-medium ${tab === t.key ? "bg-brand text-white" : "text-ink-soft hover:bg-track hover:text-ink"}`}
                    >
                      {t.icon}
                      {t.label}
                      {t.count ? (
                        <span
                          className={`rounded-full px-1.5 text-[11px] ${tab === t.key ? "bg-white/25" : "bg-track"}`}
                        >
                          {t.count}
                        </span>
                      ) : null}
                    </button>
                  ))}
              </nav>
              <div className="min-h-0 flex-1 overflow-y-auto">
                {tab === "overview" && (
                  <Overview
                    tasks={openTasks}
                    meetings={meetings.data ?? []}
                    risks={openRisks}
                    opps={openOpps}
                    go={setTab}
                  />
                )}
                {tab === "tasks" && (
                  <TasksPanel
                    customerId={deal.customerId}
                    tasks={tasks.data}
                    canManage={can("action_plans.manage")}
                    reload={() => void tasks.reload()}
                    onError={setErr}
                  />
                )}
                {tab === "calls" && <CallsPanel meetings={meetings.data} />}
                {tab === "risks" && <RisksPanel risks={risks.data} />}
                {tab === "opps" && <OppsPanel opps={opps.data} />}
                {tab === "talk" && (
                  <TalkPanel
                    deal={deal}
                    pipeline={pipeline}
                    canComment={canManage}
                    onComment={(text) => run(() => api(`/deals/${dealId}/comments`, { json: { text } }))}
                  />
                )}
              </div>
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}

// Coluna da esquerda ----------------------------------------------------------------
function HealthPanel({ deal, snapshot }: { deal: DealDetail; snapshot: HealthSnapshot | null }) {
  const tone = TONE[deal.customerHealth ?? "none"];
  const diff =
    deal.customerScore != null && deal.customerScorePrev != null
      ? deal.customerScore - deal.customerScorePrev
      : 0;
  const factors = [...(snapshot?.factors ?? [])].sort((a, b) => b.weight - a.weight).slice(0, 6);
  return (
    <section className="rounded-card border border-white/70 p-4" style={{ background: tone.bg }}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-[12px] font-semibold" style={{ color: tone.ink }}>
            Saúde do cliente (nota das calls)
          </div>
          {deal.customerScore != null ? (
            <div className="mt-1 flex items-baseline gap-1 tabular-nums" style={{ color: tone.color }}>
              <span className="text-4xl font-bold leading-none">{ten(deal.customerScore)}</span>
              <span className="text-sm font-semibold">/10</span>
            </div>
          ) : (
            <p className="mt-1 text-sm" style={{ color: tone.ink }}>
              Nenhuma call analisada ainda.
            </p>
          )}
        </div>
        <span
          className="rounded-full bg-white/80 px-2.5 py-1 text-xs font-semibold"
          style={{ color: tone.color }}
        >
          {tone.label}
        </span>
      </div>
      {deal.customerScore != null && (
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs" style={{ color: tone.ink }}>
          {deal.customerScorePrev != null && (
            <span className="flex items-center gap-1">
              {diff >= 5 ? <TrendingUp size={13} /> : diff <= -5 ? <TrendingDown size={13} /> : null}
              Anterior {ten(deal.customerScorePrev)}
            </span>
          )}
          <span>
            {deal.customerCalls} call(s) analisada(s)
            {deal.customerLastCallAt && ` · última ${day(deal.customerLastCallAt)}`}
          </span>
        </div>
      )}
      {factors.length > 0 && (
        <ul className="mt-3 space-y-1.5">
          {factors.map((f) => (
            <li key={f.indicator} className="text-xs">
              <div className="flex justify-between" style={{ color: tone.ink }}>
                <span>{INDICATOR_LABELS[f.indicator]}</span>
                <span className="font-semibold tabular-nums">{ten(f.score)}</span>
              </div>
              <div className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-white/70">
                <div
                  className="h-full rounded-full"
                  style={{ width: `${f.score}%`, background: tone.color }}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function DealForm({
  deal,
  pipeline,
  members,
  canEdit,
  mirrored,
  onMove,
  onSave,
}: {
  deal: DealDetail;
  pipeline: Pipeline;
  members: TenantMember[] | null;
  canEdit: boolean;
  mirrored: boolean;
  onMove: (stageId: string) => void;
  onSave: (json: Record<string, unknown>) => void;
}) {
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const amount = String(f.get("amount") ?? "")
      .replace(/\./g, "")
      .replace(",", ".")
      .trim();
    onSave({
      title: f.get("title"),
      amountCents: amount ? Math.round(Number(amount) * 100) : null,
      expectedCloseDate: f.get("close") || null,
      description: String(f.get("description") ?? "").trim() || null,
      ...(members ? { ownerUserId: f.get("owner") || null } : {}),
    });
  }
  return (
    <section className="rounded-card border border-line bg-white p-4">
      <h3 className="mb-3 text-sm font-semibold">Dados do negócio</h3>
      {mirrored && (
        <p className="mb-3 rounded-control bg-canvas px-3 py-2 text-xs text-ink-soft">
          Vem do Bitrix24: etapa, valor, previsão e responsável são atualizados pelo CRM
          {deal.syncedAt && ` (última atualização ${new Date(deal.syncedAt).toLocaleString("pt-BR")})`}.
        </p>
      )}
      <label className="mb-3 block text-sm">
        <span className="mb-1 block font-medium">Etapa</span>
        <select
          className="w-full rounded-control border border-line bg-white px-3 py-2"
          value={deal.stageId}
          disabled={!canEdit || deal.archived}
          onChange={(e) => onMove(e.target.value)}
        >
          {pipeline.stages.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      <form key={deal.updatedAt} onSubmit={save} className="grid gap-3">
        <Input label="Título" name="title" defaultValue={deal.title} required disabled={!canEdit} />
        <div className="grid grid-cols-2 gap-3">
          <Input
            label="Valor (R$)"
            name="amount"
            inputMode="decimal"
            defaultValue={
              deal.amountCents == null ? "" : (deal.amountCents / 100).toFixed(2).replace(".", ",")
            }
            disabled={!canEdit}
          />
          <Input
            label="Previsão de fechamento"
            name="close"
            type="date"
            defaultValue={deal.expectedCloseDate ?? ""}
            disabled={!canEdit}
          />
        </div>
        {members ? (
          <label className="block text-sm">
            <span className="mb-1 block font-medium">Responsável</span>
            <select
              name="owner"
              defaultValue={deal.ownerUserId ?? ""}
              disabled={!canEdit}
              className="w-full rounded-control border border-line bg-white px-3 py-2"
            >
              <option value="">Sem responsável</option>
              {members
                .filter((m) => m.status === "active")
                .map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.name}
                  </option>
                ))}
            </select>
          </label>
        ) : (
          <div className="text-sm">
            <span className="font-medium">Responsável:</span> {deal.ownerName ?? "—"}
          </div>
        )}
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Descrição</span>
          <textarea
            name="description"
            rows={3}
            defaultValue={deal.description ?? ""}
            disabled={!canEdit}
            className="w-full rounded-control border border-line bg-white px-3 py-2"
          />
        </label>
        {canEdit && (
          <div>
            <Button type="submit">Salvar</Button>
          </div>
        )}
      </form>
    </section>
  );
}

// Abas ------------------------------------------------------------------------------
function Box({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-card border border-line bg-white p-4">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}
const Muted = ({ children }: { children: ReactNode }) => <p className="text-sm text-ink-soft">{children}</p>;
const Loading = () => <Muted>Carregando…</Muted>;

function Overview({
  tasks,
  meetings,
  risks,
  opps,
  go,
}: {
  tasks: ActionTask[];
  meetings: Meeting[];
  risks: ChurnSignal[];
  opps: ExpansionOpportunity[];
  go: (t: Tab) => void;
}) {
  const more = (t: Tab) => (
    <button onClick={() => go(t)} className="text-xs font-medium text-brand hover:underline">
      Ver tudo
    </button>
  );
  const lastCall = meetings[0];
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Box title={`Próximas tarefas (${tasks.length})`} action={more("tasks")}>
        {tasks.length === 0 ? <Muted>Nenhuma tarefa aberta.</Muted> : <TaskList tasks={tasks.slice(0, 4)} />}
      </Box>
      <Box title="Última call" action={more("calls")}>
        {lastCall ? <MeetingRow m={lastCall} /> : <Muted>Nenhuma call com este cliente.</Muted>}
      </Box>
      <Box title={`Riscos de churn abertos (${risks.length})`} action={more("risks")}>
        {risks.length === 0 ? (
          <Muted>Nenhum risco aberto.</Muted>
        ) : (
          <ul className="space-y-2">
            {risks.slice(0, 3).map((r) => (
              <RiskRow key={r.id} r={r} />
            ))}
          </ul>
        )}
      </Box>
      <Box title={`Oportunidades de expansão (${opps.length})`} action={more("opps")}>
        {opps.length === 0 ? (
          <Muted>Nenhuma oportunidade aberta.</Muted>
        ) : (
          <ul className="space-y-2">
            {opps.slice(0, 3).map((o) => (
              <OppRow key={o.id} o={o} />
            ))}
          </ul>
        )}
      </Box>
    </div>
  );
}

function TaskList({ tasks, onToggle }: { tasks: ActionTask[]; onToggle?: (t: ActionTask) => void }) {
  return (
    <ul className="divide-y divide-line">
      {tasks.map((t) => {
        const done = t.status === "done";
        return (
          <li key={t.id} className="flex items-start gap-2 py-2 text-sm">
            <button
              disabled={!onToggle}
              onClick={() => onToggle?.(t)}
              aria-label={done ? "Reabrir tarefa" : "Concluir tarefa"}
              className="mt-0.5 shrink-0 disabled:cursor-default"
              style={{ color: done ? "#00A957" : t.status === "overdue" ? "#E5324F" : "#94A3B8" }}
            >
              {done ? <CheckCircle2 size={16} /> : <Circle size={16} />}
            </button>
            <div className="min-w-0 flex-1">
              <div className={`font-medium ${done ? "text-ink-soft line-through" : ""}`}>{t.title}</div>
              <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-ink-soft">
                <span style={{ color: t.status === "overdue" ? "#E5324F" : undefined }}>
                  {TASK_STATUS[t.status]}
                </span>
                {t.dueDate && <span>Prazo {day(t.dueDate)}</span>}
                <span>Prioridade {PRIORITY[t.priority].toLowerCase()}</span>
                <span>
                  {t.responsibleParty === "customer" ? "Com o cliente" : (t.ownerName ?? "Sem responsável")}
                </span>
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function TasksPanel({
  customerId,
  tasks,
  canManage,
  reload,
  onError,
}: {
  customerId: string;
  tasks: ActionTask[] | null;
  canManage: boolean;
  reload: () => void;
  onError: (m: string) => void;
}) {
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  async function act(fn: () => Promise<unknown>) {
    try {
      await fn();
      reload();
    } catch (e) {
      onError((e as Error).message);
    }
  }
  if (!tasks) return <Loading />;
  const open = tasks.filter((t) => t.status !== "done" && t.status !== "cancelled");
  const closed = tasks.filter((t) => t.status === "done");
  const toggle = canManage
    ? (t: ActionTask) =>
        void act(() =>
          api(`/tasks/${t.id}`, {
            method: "PATCH",
            json: { status: t.status === "done" ? "pending" : "done" },
          }),
        )
    : undefined;
  return (
    <div className="space-y-4">
      {canManage && (
        <form
          className="flex flex-wrap gap-2 rounded-card border border-line bg-white p-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (title.trim().length < 2) return;
            void act(async () => {
              await api("/tasks", { json: { title: title.trim(), customerId, dueDate: due || null } });
              setTitle("");
              setDue("");
            });
          }}
        >
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Nova tarefa para este cliente"
            className="min-w-48 flex-1 rounded-control border border-line px-3 py-2 text-sm"
            maxLength={300}
          />
          <input
            type="date"
            value={due}
            onChange={(e) => setDue(e.target.value)}
            aria-label="Prazo"
            className="rounded-control border border-line px-3 py-2 text-sm"
          />
          <Button type="submit" disabled={title.trim().length < 2}>
            Adicionar
          </Button>
        </form>
      )}
      <Box title={`Abertas (${open.length})`}>
        {open.length === 0 ? (
          <Muted>Nenhuma tarefa aberta.</Muted>
        ) : (
          <TaskList tasks={open} onToggle={toggle} />
        )}
      </Box>
      {closed.length > 0 && (
        <Box title={`Concluídas (${closed.length})`}>
          <TaskList tasks={closed} onToggle={toggle} />
        </Box>
      )}
      <p className="text-xs text-ink-soft">
        As tarefas criadas pela análise das calls aparecem aqui automaticamente. Todas ficam também em{" "}
        <Link href="/app/planos" className="underline">
          Tarefas
        </Link>
        .
      </p>
    </div>
  );
}

function MeetingRow({ m }: { m: Meeting }) {
  const when = m.endedAt ?? m.startedAt ?? m.createdAt;
  return (
    <Link
      href={`/app/calls/${m.id}`}
      className="block rounded-control border border-line p-3 text-sm hover:border-ink"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">{m.title ?? MEETING_TYPE_LABELS[m.meetingType]}</span>
        <span className="text-xs text-ink-soft">{day(when)}</span>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-soft">
        <span>{MEETING_TYPE_LABELS[m.meetingType]}</span>
        <span className={m.status === "analyzed" ? "font-semibold text-healthy" : ""}>
          {MEETING_STATUS[m.status]}
        </span>
        <span className="flex items-center gap-1">
          <BookOpen size={12} aria-hidden />
          {m.playbookName ? `${m.playbookName} v${m.playbookVersionNumber ?? 1}` : "Sem playbook"}
        </span>
        {m.ownerName && <span>{m.ownerName}</span>}
      </div>
    </Link>
  );
}

function CallsPanel({ meetings }: { meetings: Meeting[] | null }) {
  if (!meetings) return <Loading />;
  if (meetings.length === 0)
    return (
      <Box title="Calls">
        <Muted>Nenhuma call com este cliente ainda. Use o Scale Assistant na próxima reunião.</Muted>
      </Box>
    );
  const playbooks = new Map<string, number>();
  for (const m of meetings)
    if (m.playbookName) playbooks.set(m.playbookName, (playbooks.get(m.playbookName) ?? 0) + 1);
  return (
    <div className="space-y-4">
      {playbooks.size > 0 && (
        <Box title="Playbooks usados com este cliente">
          <div className="flex flex-wrap gap-2">
            {[...playbooks].map(([name, n]) => (
              <span
                key={name}
                className="flex items-center gap-1.5 rounded-full bg-brand-soft px-3 py-1 text-xs font-medium"
              >
                <BookOpen size={12} aria-hidden /> {name} · {n} call(s)
              </span>
            ))}
          </div>
        </Box>
      )}
      <Box title={`Calls (${meetings.length})`}>
        <div className="space-y-2">
          {meetings.map((m) => (
            <MeetingRow key={m.id} m={m} />
          ))}
        </div>
      </Box>
    </div>
  );
}

function RiskRow({ r }: { r: ChurnSignal }) {
  const strong = r.severity === "critical" || r.severity === "high";
  return (
    <li className="rounded-control border border-line p-3 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">{r.factorLabel}</span>
        <span className={`badge ${strong ? "badge-risk" : "badge-attention"}`}>{SEVERITY[r.severity]}</span>
      </div>
      {r.recommendation && <p className="mt-1 text-xs text-ink-soft">{r.recommendation}</p>}
      <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-ink-soft">
        {r.recurrence > 1 && <span>Apareceu em {r.recurrence} calls</span>}
        {r.revenueAtRiskCents != null && <span>Receita em risco {formatBRL(r.revenueAtRiskCents)}</span>}
        {r.nextAction && <span>Próxima ação: {r.nextAction}</span>}
      </div>
    </li>
  );
}

function RisksPanel({ risks }: { risks: ChurnSignal[] | null }) {
  if (!risks) return <Loading />;
  return (
    <Box
      title={`Sinais de churn (${risks.length})`}
      action={
        <Link href="/app/churn" className="text-xs text-brand hover:underline">
          Churn Radar
        </Link>
      }
    >
      {risks.length === 0 ? (
        <Muted>Nenhum sinal de churn nas calls deste cliente.</Muted>
      ) : (
        <ul className="space-y-2">
          {risks.map((r) => (
            <RiskRow key={r.id} r={r} />
          ))}
        </ul>
      )}
    </Box>
  );
}

function OppRow({ o }: { o: ExpansionOpportunity }) {
  return (
    <li className="rounded-control border border-line p-3 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">{o.typeLabel}</span>
        {o.potentialCents != null && (
          <span className="text-xs font-semibold text-healthy">{formatBRL(o.potentialCents)}</span>
        )}
      </div>
      <p className="mt-1 text-xs text-ink-soft">{o.need}</p>
      {(o.product || o.nextAction) && (
        <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-ink-soft">
          {o.product && <span>Produto: {o.product}</span>}
          {o.nextAction && <span>Próxima ação: {o.nextAction}</span>}
        </div>
      )}
    </li>
  );
}

function OppsPanel({ opps }: { opps: ExpansionOpportunity[] | null }) {
  if (!opps) return <Loading />;
  return (
    <Box
      title={`Oportunidades de expansão (${opps.length})`}
      action={
        <Link href="/app/expansao" className="text-xs text-brand hover:underline">
          Ver todas
        </Link>
      }
    >
      {opps.length === 0 ? (
        <Muted>Nenhuma oportunidade identificada nas calls deste cliente.</Muted>
      ) : (
        <ul className="space-y-2">
          {opps.map((o) => (
            <OppRow key={o.id} o={o} />
          ))}
        </ul>
      )}
    </Box>
  );
}

function TalkPanel({
  deal,
  pipeline,
  canComment,
  onComment,
}: {
  deal: DealDetail;
  pipeline: Pipeline;
  canComment: boolean;
  onComment: (text: string) => Promise<void>;
}) {
  const [comment, setComment] = useState("");
  const stageName = (id: unknown) => pipeline.stages.find((s) => s.id === id)?.name;
  return (
    <Box title="Conversa e histórico">
      {canComment && (
        <form
          className="mb-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!comment.trim()) return;
            void onComment(comment).then(() => setComment(""));
          }}
        >
          <input
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Escreva um comentário para o time"
            className="flex-1 rounded-control border border-line px-3 py-2 text-sm"
            maxLength={4000}
          />
          <Button type="submit" variant="ghost" disabled={!comment.trim()}>
            Enviar
          </Button>
        </form>
      )}
      <ol className="space-y-2 text-sm">
        {deal.events.map((ev) => (
          <li key={ev.id} className="border-l-2 border-line pl-3">
            <div className="text-xs text-ink-soft">
              {ev.actorName ?? (ev.data.source === "bitrix24" ? "Bitrix24" : "Sistema")} ·{" "}
              {new Date(ev.createdAt).toLocaleString("pt-BR")}
            </div>
            {ev.type === "comment" && <p className="whitespace-pre-wrap">{ev.body}</p>}
            {ev.type === "created" && <p>Criou o negócio em {stageName(ev.data.stageId) ?? "uma etapa"}.</p>}
            {ev.type === "moved" && (
              <p>
                Moveu de <b>{String(ev.data.fromName ?? "—")}</b> para <b>{String(ev.data.toName ?? "—")}</b>.
              </p>
            )}
            {ev.type === "updated" && (
              <p>
                Alterou{" "}
                {((ev.data.fields as string[] | undefined) ?? []).map((f) => FIELDS[f] ?? f).join(", ")}.
              </p>
            )}
            {ev.type === "archived" && (
              <p>{ev.data.reason ? `Saiu do quadro: ${String(ev.data.reason)}.` : "Arquivou o negócio."}</p>
            )}
            {ev.type === "restored" && <p>Restaurou o negócio.</p>}
          </li>
        ))}
      </ol>
    </Box>
  );
}
