"use client";

import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import type { Board, Customer, Deal, Pipeline, PipelineStage, TenantMember } from "@sci/contracts";
import {
  Building2,
  CalendarClock,
  Minus,
  Phone,
  Plus,
  RefreshCw,
  Settings2,
  TrendingDown,
  TrendingUp,
  X,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState, type FormEvent } from "react";
import { DealDrawer } from "@/components/deal-drawer";
import { Button, Empty, ErrorText, Input, PageHeader } from "@/components/ui";
import { api, formatBRL } from "@/lib/api";
import { useSession } from "@/lib/session";
import { useApi } from "@/lib/use-api";

const PIPE_KEY = "sci.funil";

export default function FunilPage() {
  return (
    <Suspense fallback={null}>
      <Funil />
    </Suspense>
  );
}

function Funil() {
  const { can } = useSession();
  const canManage = can("customers.manage");
  // Criar funil e mexer nas etapas é de administrador ou gestor; o colaborador só trabalha os negócios.
  const canPipelines = canManage && can("pipelines.manage");
  const params = useSearchParams();
  const pipes = useApi<Pipeline[]>("/pipelines");
  const members = useApi<TenantMember[]>(can("users.read") ? "/members" : null);
  const [pipeId, setPipeId] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [board, setBoard] = useState<Board | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(params.get("negocio"));
  const [dialog, setDialog] = useState<"pipeline" | "stages" | "deal" | null>(null);
  const [newDealStage, setNewDealStage] = useState<string | null>(null);

  // Funil escolhido: o último usado neste navegador, senão o primeiro
  useEffect(() => {
    if (!pipes.data?.length) return;
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(PIPE_KEY);
    } catch {
      /* sem armazenamento: usa o primeiro */
    }
    const fromLink = params.get("funil");
    setPipeId((cur) =>
      cur && pipes.data!.some((p) => p.id === cur)
        ? cur
        : fromLink && pipes.data!.some((p) => p.id === fromLink)
          ? fromLink
          : saved && pipes.data!.some((p) => p.id === saved)
            ? saved
            : pipes.data![0]!.id,
    );
  }, [pipes.data, params]);

  const loadBoard = async () => {
    if (!pipeId) return;
    try {
      const qs = q.trim() ? `?q=${encodeURIComponent(q.trim())}` : "";
      setBoard(await api<Board>(`/pipelines/${pipeId}/board${qs}`));
      setErr(null);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  useEffect(() => {
    const t = setTimeout(() => void loadBoard(), q ? 250 : 0);
    return () => clearTimeout(t);
  }, [pipeId, q]);

  function choose(id: string) {
    setPipeId(id);
    try {
      localStorage.setItem(PIPE_KEY, id);
    } catch {
      /* ignora */
    }
  }

  if (pipes.error) return <ErrorText>{pipes.error}</ErrorText>;
  if (!pipes.data) return <p className="text-sm text-ink-soft">Carregando…</p>;
  // Funil espelhado do Bitrix24: etapa, dados e cards vêm do CRM; aqui só leitura e comentários
  const mirrored = board?.pipeline.source === "bitrix24";

  return (
    <>
      <PageHeader
        title="Funil de negócios"
        subtitle="Cada card é um negócio ligado a uma empresa da carteira. Arraste entre as etapas para avançar."
        actions={
          pipes.data.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Funil"
                className="h-10 rounded-control border border-line bg-white px-3 text-sm"
                value={pipeId ?? ""}
                onChange={(e) => choose(e.target.value)}
              >
                {pipes.data.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.openDeals})
                  </option>
                ))}
              </select>
              <input
                type="search"
                placeholder="Buscar negócio ou empresa"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                className="h-10 w-56 rounded-control border border-line bg-white px-3 text-sm"
              />
              {canManage && (
                <>
                  {canPipelines && !mirrored && (
                    <Button variant="ghost" onClick={() => setDialog("stages")} aria-label="Etapas do funil">
                      <Settings2 size={15} /> Etapas
                    </Button>
                  )}
                  {canPipelines && (
                    <Button variant="ghost" onClick={() => setDialog("pipeline")}>
                      <Plus size={15} /> Funil
                    </Button>
                  )}
                  {!mirrored && (
                    <Button
                      onClick={() => {
                        setNewDealStage(null);
                        setDialog("deal");
                      }}
                    >
                      <Plus size={15} /> Negócio
                    </Button>
                  )}
                </>
              )}
            </div>
          )
        }
      />
      {err && <ErrorText>{err}</ErrorText>}
      {mirrored && (
        <p className="mb-3 flex items-center gap-2 rounded-control border border-line bg-white px-3 py-2 text-xs text-ink-soft">
          <RefreshCw size={13} aria-hidden />
          <span>
            <strong className="text-ink">Espelho do Bitrix24</strong> · etapas e negócios são atualizados
            automaticamente pelo CRM. Para mover um negócio, mude a etapa no Bitrix24. Comentários do time
            ficam aqui.
          </span>
        </p>
      )}

      {pipes.data.length === 0 ? (
        <Empty title="Nenhum funil criado ainda">
          {canPipelines ? (
            <>
              Crie o primeiro funil (por exemplo, Renovação ou Expansão) com as etapas da sua operação.
              <div className="mt-4">
                <Button onClick={() => setDialog("pipeline")}>
                  <Plus size={15} /> Criar funil
                </Button>
              </div>
            </>
          ) : (
            "Peça a um gestor para criar o funil."
          )}
        </Empty>
      ) : (
        board && (
          <>
            <BoardSummary board={board} />
            <BoardView
              board={board}
              setBoard={setBoard}
              canManage={canManage && !mirrored}
              onOpen={setOpen}
              onNew={(stageId) => {
                setNewDealStage(stageId);
                setDialog("deal");
              }}
              onError={(m) => {
                // recarrega o quadro real e só então mostra o erro (o recarregamento limpa a mensagem)
                void loadBoard().then(() => setErr(m));
              }}
            />
          </>
        )
      )}

      {open && board && (
        <DealDrawer
          dealId={open}
          pipeline={board.pipeline}
          members={members.data}
          canManage={canManage}
          onClose={() => setOpen(null)}
          onChanged={() => void loadBoard()}
        />
      )}
      {dialog === "pipeline" && (
        <NewPipeline
          onClose={() => setDialog(null)}
          onCreated={async (p) => {
            setDialog(null);
            await pipes.reload();
            choose(p.id);
          }}
        />
      )}
      {dialog === "stages" && board && (
        <StagesDialog
          pipeline={board.pipeline}
          onClose={() => setDialog(null)}
          onChanged={async () => {
            await pipes.reload();
            await loadBoard();
          }}
        />
      )}
      {dialog === "deal" && board && (
        <NewDeal
          pipeline={board.pipeline}
          stageId={newDealStage ?? board.pipeline.stages[0]?.id ?? ""}
          onClose={() => setDialog(null)}
          onCreated={async (d) => {
            setDialog(null);
            await loadBoard();
            setOpen(d.id);
          }}
        />
      )}
    </>
  );
}

// Quadro ---------------------------------------------------------------------------
function BoardView({
  board,
  setBoard,
  canManage,
  onOpen,
  onNew,
  onError,
}: {
  board: Board;
  setBoard: (b: Board) => void;
  canManage: boolean;
  onOpen: (id: string) => void;
  onNew: (stageId: string) => void;
  onError: (msg: string) => void;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor),
  );
  const [dragging, setDragging] = useState<Deal | null>(null);
  const byStage = useMemo(() => {
    const m = new Map<string, Deal[]>();
    for (const s of board.pipeline.stages) m.set(s.id, []);
    for (const d of board.deals) m.get(d.stageId)?.push(d);
    for (const list of m.values()) list.sort((a, b) => a.position - b.position);
    return m;
  }, [board]);

  async function onDragEnd(e: DragEndEvent) {
    setDragging(null);
    const deal = board.deals.find((d) => d.id === e.active.id);
    const over = e.over?.id ? String(e.over.id) : null;
    if (!deal || !over) return;
    let stageId: string;
    let position: number;
    if (over.startsWith("stage:")) {
      // solto na coluna: vai para o fim
      stageId = over.slice(6);
      const list = (byStage.get(stageId) ?? []).filter((d) => d.id !== deal.id);
      position = list.length ? list[list.length - 1]!.position + 1024 : 1024;
    } else {
      // solto sobre um card: entra antes dele
      const target = board.deals.find((d) => d.id === over);
      if (!target || target.id === deal.id) return;
      stageId = target.stageId;
      const list = (byStage.get(stageId) ?? []).filter((d) => d.id !== deal.id);
      const i = list.findIndex((d) => d.id === target.id);
      const prev = list[i - 1];
      position = prev ? (prev.position + target.position) / 2 : target.position - 1024;
    }
    if (stageId === deal.stageId && position === deal.position) return;
    const kind = board.pipeline.stages.find((s) => s.id === stageId)?.kind ?? "open";
    // atualização otimista
    setBoard({
      ...board,
      deals: board.deals.map((d) => (d.id === deal.id ? { ...d, stageId, position, status: kind } : d)),
    });
    try {
      await api(`/deals/${deal.id}/move`, { json: { stageId, position } });
    } catch (err) {
      onError((err as Error).message);
    }
  }

  return (
    <DndContext
      sensors={sensors}
      onDragStart={(e) => setDragging(board.deals.find((d) => d.id === e.active.id) ?? null)}
      onDragCancel={() => setDragging(null)}
      onDragEnd={(e) => void onDragEnd(e)}
    >
      <div className="-mx-1 flex gap-3 overflow-x-auto px-1 pb-4">
        {board.pipeline.stages.map((s) => (
          <Column
            key={s.id}
            stage={s}
            deals={byStage.get(s.id) ?? []}
            canManage={canManage}
            onOpen={onOpen}
            onNew={() => onNew(s.id)}
          />
        ))}
      </div>
      <DragOverlay>{dragging && <CardView deal={dragging} overlay />}</DragOverlay>
    </DndContext>
  );
}

/**
 * Tom da etapa alinhado às cores da saúde do cliente (as mesmas do dashboard).
 * Ganho é verde e perdido é vermelho. Nas etapas em andamento, o nome decide: risco/cancelamento em
 * vermelho, atenção em amarelo, expansão/oportunidade/renovação em verde; o resto fica azul.
 * Uma cor escolhida à mão em "Etapas" (diferente das cores padrão) sempre vale.
 */
const STAGE_TONE = {
  blue: { dot: "#2B47FF", bg: "linear-gradient(180deg,#F3F5FF,#FFFFFF 140px)", ring: "#D6DDFF" },
  green: { dot: "#00A957", bg: "linear-gradient(180deg,#F0FCF5,#FFFFFF 140px)", ring: "#C3EFD7" },
  amber: { dot: "#E09B00", bg: "linear-gradient(180deg,#FFFBEB,#FFFFFF 140px)", ring: "#FFE79A" },
  red: { dot: "#E5324F", bg: "linear-gradient(180deg,#FFF3F5,#FFFFFF 140px)", ring: "#FFD0D8" },
} as const;
type StageTone = keyof typeof STAGE_TONE;
const DEFAULT_COLORS = new Set(["#2b47ff", "#007a40", "#d9481c"]);
const fold = (t: string) =>
  t
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
function stageTone(stage: PipelineStage): StageTone {
  if (stage.kind === "won") return "green";
  if (stage.kind === "lost") return "red";
  const n = fold(stage.name);
  if (/risco|cancel|churn|perd|inadimpl|critic/.test(n)) return "red";
  if (/atencao|alerta|pendenc|aviso/.test(n)) return "amber";
  if (/expans|oportunidade|upsell|cross|upgrade|renova|ganh|sucesso|saudav/.test(n)) return "green";
  return "blue";
}
function stageColors(stage: PipelineStage) {
  const tone = STAGE_TONE[stageTone(stage)];
  const custom = !DEFAULT_COLORS.has(stage.color.toLowerCase());
  return { ...tone, dot: custom ? stage.color : tone.dot };
}

function Column({
  stage,
  deals,
  canManage,
  onOpen,
  onNew,
}: {
  stage: PipelineStage;
  deals: Deal[];
  canManage: boolean;
  onOpen: (id: string) => void;
  onNew: () => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `stage:${stage.id}`, disabled: !canManage });
  const total = deals.reduce((a, d) => a + (d.amountCents ?? 0), 0);
  const tone = stageColors(stage);
  return (
    <section
      aria-label={`Etapa ${stage.name}`}
      className="flex w-[284px] shrink-0 flex-col rounded-card border"
      style={{ background: tone.bg, borderColor: tone.ring }}
    >
      <header className="px-3 pb-2 pt-3">
        <div className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: tone.dot }} aria-hidden />
          <h2 className="flex-1 truncate text-[13px] font-semibold">{stage.name}</h2>
          <span className="rounded-full bg-white px-2 text-[11px] font-semibold tabular-nums text-ink-soft shadow-sm">
            {deals.length}
          </span>
          {canManage && stage.kind === "open" && (
            <button
              onClick={onNew}
              className="rounded p-0.5 text-ink-soft hover:bg-white hover:text-ink"
              aria-label={`Criar negócio em ${stage.name}`}
            >
              <Plus size={14} />
            </button>
          )}
        </div>
        <p className="mt-1 pl-[18px] text-[12px] font-semibold tabular-nums" style={{ color: tone.dot }}>
          {total ? formatBRL(total) : "R$ 0"}
          {stage.kind !== "open" && (
            <span className="font-medium text-ink-soft"> · {stage.kind === "won" ? "ganho" : "perdido"}</span>
          )}
        </p>
        <div className="mt-2 h-[3px] rounded-full" style={{ background: tone.dot, opacity: 0.7 }} />
      </header>
      <div
        ref={setNodeRef}
        className={`flex min-h-32 flex-1 flex-col gap-2 rounded-b-card px-2 pb-3 transition-colors ${isOver ? "bg-brand-soft" : ""}`}
      >
        {deals.map((d) => (
          <DraggableCard
            key={d.id}
            deal={d}
            stageTone={stageTone(stage)}
            canManage={canManage}
            onOpen={() => onOpen(d.id)}
          />
        ))}
        {deals.length === 0 && (
          <div className="rounded-control border border-dashed border-line px-3 py-6 text-center text-[12px] text-ink-soft">
            {canManage ? "Arraste negócios para cá" : "Nenhum negócio nesta etapa"}
          </div>
        )}
      </div>
    </section>
  );
}

function DraggableCard({
  deal,
  stageTone,
  canManage,
  onOpen,
}: {
  deal: Deal;
  stageTone: StageTone;
  canManage: boolean;
  onOpen: () => void;
}) {
  const drag = useDraggable({ id: deal.id, disabled: !canManage });
  const drop = useDroppable({ id: deal.id, disabled: !canManage });
  return (
    <div
      ref={(el) => {
        drag.setNodeRef(el);
        drop.setNodeRef(el);
      }}
      {...drag.attributes}
      {...drag.listeners}
      className={`${drag.isDragging ? "opacity-40" : ""} ${drop.isOver && !drag.isDragging ? "border-t-2 border-ink pt-1" : ""}`}
    >
      <CardView deal={deal} stageTone={stageTone} onOpen={onOpen} />
    </div>
  );
}

/** Cores do card no visual claro e vibrante: fundo em gradiente suave pela saúde do cliente. */
const CARD_TONE = {
  healthy: {
    bg: "linear-gradient(145deg,#F0FCF5,#D4F5E3)",
    ring: "#C3EFD7",
    bar: "#00A957",
    label: "Saudável",
  },
  attention: {
    bg: "linear-gradient(145deg,#FFFBEB,#FFEFB8)",
    ring: "#FFE79A",
    bar: "#E09B00",
    label: "Atenção",
  },
  high_risk: {
    bg: "linear-gradient(145deg,#FFF3F5,#FFDDE3)",
    ring: "#FFD0D8",
    bar: "#E5324F",
    label: "Em risco",
  },
  none: { bg: "#FFFFFF", ring: "#E5E8EF", bar: "#94A3B8", label: "Sem análise" },
} as const;

const TONE_HEALTH = { green: "healthy", amber: "attention", red: "high_risk", blue: null } as const;

function CardView({
  deal,
  stageTone,
  onOpen,
  overlay,
}: {
  deal: Deal;
  stageTone?: StageTone;
  onOpen?: () => void;
  overlay?: boolean;
}) {
  const late =
    deal.status === "open" &&
    deal.expectedCloseDate &&
    deal.expectedCloseDate < new Date().toISOString().slice(0, 10);
  // Saúde do cliente manda na cor; sem análise, o card acompanha a cor da etapa
  const fromStage = stageTone ? TONE_HEALTH[stageTone] : null;
  const tone = deal.customerHealth
    ? CARD_TONE[deal.customerHealth]
    : { ...CARD_TONE[fromStage ?? "none"], label: CARD_TONE.none.label };
  return (
    <article
      onClick={onOpen}
      onKeyDown={(e) => e.key === "Enter" && onOpen?.()}
      tabIndex={0}
      className={`relative cursor-pointer overflow-hidden rounded-xl border p-3 pl-3.5 text-left shadow-sm transition-shadow hover:shadow-md ${overlay ? "rotate-[1.5deg] shadow-lg" : ""}`}
      style={{ background: tone.bg, borderColor: tone.ring }}
      aria-label={`Abrir negócio ${deal.title}`}
    >
      <span className="absolute inset-y-0 left-0 w-1" style={{ background: tone.bar }} aria-hidden />
      <div className="flex items-start justify-between gap-2">
        <p className="line-clamp-2 text-[13px] font-semibold leading-snug">{deal.title}</p>
        {deal.source === "bitrix24" && (
          <span className="shrink-0 rounded-full bg-white/80 px-1.5 py-px text-[10px] font-medium text-ink-soft">
            Bitrix24
          </span>
        )}
      </div>
      <p className="mt-1.5 text-[15px] font-semibold tabular-nums tracking-tight">
        {deal.amountCents != null ? formatBRL(deal.amountCents) : "—"}
      </p>
      <div className="mt-2 space-y-1 text-[12px] text-ink-soft">
        <p className="flex items-center gap-1.5 truncate">
          <Building2 size={12} className="shrink-0" aria-hidden />
          {deal.customerName}
        </p>
        {deal.expectedCloseDate && (
          <p className={`flex items-center gap-1.5 ${late ? "font-semibold text-risk" : ""}`}>
            <CalendarClock size={12} className="shrink-0" aria-hidden />
            Fechamento {new Date(`${deal.expectedCloseDate}T12:00:00`).toLocaleDateString("pt-BR")}
          </p>
        )}
      </div>
      <CallScore deal={deal} color={tone.bar} />
      <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-black/5 pt-2 text-[11.5px]">
        <span className="flex min-w-0 items-center gap-1.5 text-ink-soft">
          <span
            className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full bg-white text-[9px] font-semibold text-ink"
            aria-hidden
          >
            {(deal.ownerName ?? "?").slice(0, 1).toUpperCase()}
          </span>
          <span className="truncate">{deal.ownerName ?? "Sem responsável"}</span>
        </span>
        <span className="shrink-0 text-ink-soft" title={tone.label}>
          {deal.customerLastCallAt ? (
            <>
              <Phone size={10} className="mr-1 inline" aria-hidden />
              {deal.customerCalls} ·{" "}
              {new Date(deal.customerLastCallAt).toLocaleDateString("pt-BR", {
                day: "2-digit",
                month: "2-digit",
              })}
            </>
          ) : (
            <span className="font-semibold" style={{ color: tone.bar }}>
              {tone.label}
            </span>
          )}
        </span>
      </div>
    </article>
  );
}

/** Nota das calls do cliente (Customer Health 0–10 da última análise), tendência e última call. */
function CallScore({ deal, color }: { deal: Deal; color: string }) {
  const ten = (v: number) => (Math.round(v) / 10).toLocaleString("pt-BR", { minimumFractionDigits: 1 });
  if (deal.customerScore == null)
    return (
      <div className="mt-2.5 rounded-lg border border-dashed border-black/10 bg-white/50 px-2 py-1.5 text-[11.5px] text-ink-soft">
        {deal.customerCalls ? `${deal.customerCalls} call(s) sem nota` : "Nenhuma call analisada ainda"}
      </div>
    );
  const diff = deal.customerScorePrev == null ? 0 : deal.customerScore - deal.customerScorePrev;
  const Trend = diff >= 5 ? TrendingUp : diff <= -5 ? TrendingDown : Minus;
  const trendText = diff >= 5 ? "subiu" : diff <= -5 ? "caiu" : "estável";
  return (
    <div className="mt-2.5 flex items-center gap-2 rounded-lg bg-white/70 px-2 py-1.5">
      <div
        className="flex items-baseline gap-0.5 tabular-nums"
        style={{ color }}
        title="Customer Health da última call analisada"
      >
        <span className="text-[17px] font-bold leading-none">{ten(deal.customerScore)}</span>
        <span className="text-[10px] font-semibold">/10</span>
      </div>
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-black/5" aria-hidden>
        <div className="h-full rounded-full" style={{ width: `${deal.customerScore}%`, background: color }} />
      </div>
      <span
        className="flex items-center gap-0.5 text-[10.5px] font-medium text-ink-soft"
        title={
          deal.customerScorePrev == null
            ? "Primeira call analisada"
            : `Call anterior: ${ten(deal.customerScorePrev)}`
        }
      >
        <Trend
          size={12}
          aria-hidden
          style={{ color: diff <= -5 ? "#E5324F" : diff >= 5 ? "#00A957" : undefined }}
        />
        {deal.customerScorePrev == null ? "1ª call" : trendText}
      </span>
      <span className="sr-only">
        Nota {ten(deal.customerScore)} de 10, {trendText}, {deal.customerCalls} calls analisadas
      </span>
    </div>
  );
}

/** Resumo do funil no topo do quadro, nos mesmos cartões em gradiente do dashboard. */
function BoardSummary({ board }: { board: Board }) {
  const sum = (ds: Deal[]) => ds.reduce((a, d) => a + (d.amountCents ?? 0), 0);
  const open = board.deals.filter((d) => d.status === "open");
  const won = board.deals.filter((d) => d.status === "won");
  const risk = open.filter((d) => d.customerHealth === "high_risk");
  const items = [
    {
      label: "Em andamento",
      value: `${open.length}`,
      sub: formatBRL(sum(open)),
      color: "#2B47FF",
      ink: "#1A2A8F",
      bg: "linear-gradient(145deg,#F3F5FF,#E2E8FF)",
    },
    {
      label: "Ganhos",
      value: `${won.length}`,
      sub: formatBRL(sum(won)),
      color: "#00A957",
      ink: "#00562C",
      bg: "linear-gradient(145deg,#F0FCF5,#D4F5E3)",
    },
    {
      label: "Clientes em risco",
      value: `${risk.length}`,
      sub: formatBRL(sum(risk)),
      color: "#E5324F",
      ink: "#8C1027",
      bg: "linear-gradient(145deg,#FFF3F5,#FFDDE3)",
    },
  ];
  return (
    <div className="mb-4 grid gap-3 sm:grid-cols-3">
      {items.map((i) => (
        <div
          key={i.label}
          className="rounded-card border border-white/70 px-4 py-3"
          style={{ background: i.bg }}
        >
          <div className="text-[12px] font-semibold" style={{ color: i.ink }}>
            {i.label}
          </div>
          <div className="mt-0.5 flex items-baseline gap-2">
            <span className="text-2xl font-semibold tabular-nums" style={{ color: i.color }}>
              {i.value}
            </span>
            <span className="text-[13px] font-medium tabular-nums" style={{ color: i.ink }}>
              {i.sub}
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}

// Diálogos -----------------------------------------------------------------------
function Dialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink/30 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="mt-16 w-full max-w-lg rounded-card border border-ink bg-white p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="font-display text-lg font-medium">{title}</h2>
          <button onClick={onClose} aria-label="Fechar" className="rounded-control p-1 hover:bg-track">
            <X size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function NewPipeline({ onClose, onCreated }: { onClose: () => void; onCreated: (p: Pipeline) => void }) {
  const [err, setErr] = useState<string | null>(null);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const open = String(f.get("stages") ?? "")
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((name) => ({ name, kind: "open" as const }));
    const won = String(f.get("won") ?? "").trim();
    const lost = String(f.get("lost") ?? "").trim();
    const stages = [
      ...open,
      ...(won ? [{ name: won, kind: "won" as const }] : []),
      ...(lost ? [{ name: lost, kind: "lost" as const }] : []),
    ];
    if (!open.length) return setErr("Informe ao menos uma etapa em andamento.");
    try {
      onCreated(await api<Pipeline>("/pipelines", { json: { name: f.get("name"), stages } }));
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  }
  return (
    <Dialog title="Novo funil" onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} className="grid gap-3">
        <Input label="Nome do funil" name="name" required maxLength={80} placeholder="Ex.: Renovação" />
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Etapas em andamento (uma por linha, na ordem)</span>
          <textarea
            name="stages"
            rows={4}
            required
            className="w-full rounded-control border border-ink-soft/50 px-3 py-2"
            defaultValue={"Diagnóstico\nProposta\nNegociação"}
          />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <Input label="Etapa de ganho" name="won" defaultValue="Ganho" maxLength={60} />
          <Input label="Etapa de perda" name="lost" defaultValue="Perdido" maxLength={60} />
        </div>
        <p className="text-xs text-ink-soft">Você pode renomear, reordenar e incluir etapas depois.</p>
        {err && <ErrorText>{err}</ErrorText>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit">Criar funil</Button>
        </div>
      </form>
    </Dialog>
  );
}

function StagesDialog({
  pipeline,
  onClose,
  onChanged,
}: {
  pipeline: Pipeline;
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const [err, setErr] = useState<string | null>(null);
  const [name, setName] = useState(pipeline.name);
  const [newStage, setNewStage] = useState("");
  async function run(fn: () => Promise<unknown>) {
    setErr(null);
    try {
      await fn();
      await onChanged();
    } catch (e) {
      setErr((e as Error).message);
    }
  }
  return (
    <Dialog title="Etapas do funil" onClose={onClose}>
      <div className="grid gap-4 text-sm">
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => api(`/pipelines/${pipeline.id}`, { method: "PATCH", json: { name } }));
          }}
        >
          <div className="flex-1">
            <Input
              label="Nome do funil"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={80}
            />
          </div>
          <Button type="submit" variant="ghost" disabled={!name.trim() || name === pipeline.name}>
            Renomear
          </Button>
        </form>
        <ol className="grid gap-2">
          {pipeline.stages.map((s, i) => (
            <li
              key={s.id}
              className="flex flex-wrap items-center gap-2 rounded-control border border-line p-2"
            >
              <input
                type="color"
                aria-label={`Cor de ${s.name}`}
                defaultValue={s.color}
                onBlur={(e) =>
                  e.target.value !== s.color &&
                  void run(() =>
                    api(`/pipeline-stages/${s.id}`, { method: "PATCH", json: { color: e.target.value } }),
                  )
                }
                className="h-7 w-7 cursor-pointer rounded border border-line"
              />
              <input
                aria-label="Nome da etapa"
                defaultValue={s.name}
                maxLength={60}
                onBlur={(e) =>
                  e.target.value.trim() &&
                  e.target.value.trim() !== s.name &&
                  void run(() =>
                    api(`/pipeline-stages/${s.id}`, {
                      method: "PATCH",
                      json: { name: e.target.value.trim() },
                    }),
                  )
                }
                className="min-w-0 flex-1 rounded-control border border-line px-2 py-1"
              />
              <select
                aria-label="Tipo da etapa"
                value={s.kind}
                onChange={(e) =>
                  void run(() =>
                    api(`/pipeline-stages/${s.id}`, { method: "PATCH", json: { kind: e.target.value } }),
                  )
                }
                className="rounded-control border border-line px-1.5 py-1"
              >
                <option value="open">Em andamento</option>
                <option value="won">Ganho</option>
                <option value="lost">Perdido</option>
              </select>
              <button
                aria-label="Subir"
                disabled={i === 0}
                className="px-1 disabled:opacity-30"
                onClick={() =>
                  void run(() =>
                    api(`/pipeline-stages/${s.id}`, { method: "PATCH", json: { position: i - 1 } }),
                  )
                }
              >
                ↑
              </button>
              <button
                aria-label="Descer"
                disabled={i === pipeline.stages.length - 1}
                className="px-1 disabled:opacity-30"
                onClick={() =>
                  void run(() =>
                    api(`/pipeline-stages/${pipeline.stages[i + 1]!.id}`, {
                      method: "PATCH",
                      json: { position: i },
                    }),
                  )
                }
              >
                ↓
              </button>
              <button
                className="text-xs text-risk hover:underline"
                onClick={() =>
                  void run(() =>
                    api(`/pipeline-stages/${s.id}`, { method: "PATCH", json: { archived: true } }),
                  )
                }
              >
                Remover
              </button>
            </li>
          ))}
        </ol>
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await api(`/pipelines/${pipeline.id}/stages`, { json: { name: newStage.trim() } });
              setNewStage("");
            });
          }}
        >
          <div className="flex-1">
            <Input
              label="Nova etapa"
              value={newStage}
              onChange={(e) => setNewStage(e.target.value)}
              maxLength={60}
            />
          </div>
          <Button type="submit" variant="ghost" disabled={!newStage.trim()}>
            <Plus size={15} /> Incluir
          </Button>
        </form>
        <p className="text-xs text-ink-soft">
          Etapas com negócios não podem ser removidas: mova os negócios antes. Negócios em etapas de ganho ou
          perda ficam como fechados.
        </p>
        {err && <ErrorText>{err}</ErrorText>}
      </div>
    </Dialog>
  );
}

function NewDeal({
  pipeline,
  stageId,
  onClose,
  onCreated,
}: {
  pipeline: Pipeline;
  stageId: string;
  onClose: () => void;
  onCreated: (d: Deal) => void;
}) {
  const [err, setErr] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [customer, setCustomer] = useState<Customer | null>(null);
  const found = useApi<{ items: Customer[] }>(
    customer ? null : `/customers?limit=8${search.trim() ? `&q=${encodeURIComponent(search.trim())}` : ""}`,
  );
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!customer) return setErr("Escolha a empresa da carteira.");
    const f = new FormData(e.currentTarget);
    const amount = String(f.get("amount") ?? "")
      .replace(/\./g, "")
      .replace(",", ".")
      .trim();
    try {
      onCreated(
        await api<Deal>("/deals", {
          json: {
            pipelineId: pipeline.id,
            stageId: f.get("stage"),
            customerId: customer.id,
            title: f.get("title"),
            amountCents: amount ? Math.round(Number(amount) * 100) : null,
            expectedCloseDate: f.get("close") || null,
          },
        }),
      );
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  }
  return (
    <Dialog title="Novo negócio" onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} className="grid gap-3">
        <div className="text-sm">
          <span className="mb-1 block font-medium">Empresa da carteira</span>
          {customer ? (
            <div className="flex items-center justify-between rounded-control border border-ink px-3 py-2">
              <span className="font-medium">{customer.name}</span>
              <button
                type="button"
                className="text-xs text-ink-soft hover:underline"
                onClick={() => setCustomer(null)}
              >
                Trocar
              </button>
            </div>
          ) : (
            <>
              <input
                autoFocus
                type="search"
                placeholder="Buscar empresa pelo nome"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full rounded-control border border-ink-soft/50 px-3 py-2"
              />
              <ul className="mt-1 max-h-48 overflow-y-auto rounded-control border border-line">
                {found.data?.items.map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      onClick={() => setCustomer(c)}
                      className="w-full px-3 py-1.5 text-left hover:bg-track"
                    >
                      {c.name}
                      {c.ownerName && <span className="text-xs text-ink-soft"> · {c.ownerName}</span>}
                    </button>
                  </li>
                ))}
                {found.data && !found.data.items.length && (
                  <li className="px-3 py-2 text-xs text-ink-soft">
                    Nenhuma empresa encontrada. Cadastre na Carteira de Clientes (ou importe do Bitrix24).
                  </li>
                )}
              </ul>
            </>
          )}
        </div>
        <Input
          label="Título do negócio"
          name="title"
          required
          maxLength={160}
          placeholder="Ex.: Renovação 2027"
        />
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Etapa</span>
          <select
            name="stage"
            defaultValue={stageId}
            className="w-full rounded-control border border-ink-soft/50 px-3 py-2"
          >
            {pipeline.stages.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <div className="grid grid-cols-2 gap-3">
          <Input label="Valor (R$)" name="amount" inputMode="decimal" placeholder="Opcional" />
          <Input label="Previsão de fechamento" name="close" type="date" />
        </div>
        {err && <ErrorText>{err}</ErrorText>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" disabled={!customer}>
            Criar negócio
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
