"use client";

import type { DealDetail, Pipeline, TenantMember } from "@sci/contracts";
import { Archive, ArchiveRestore, ExternalLink, MessageSquare, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { HealthBadge } from "@/components/health";
import { Button, ErrorText, Input } from "@/components/ui";
import { api, formatBRL } from "@/lib/api";

const STATUS = { open: "Em andamento", won: "Ganho", lost: "Perdido" } as const;
const FIELDS: Record<string, string> = {
  title: "título",
  customerId: "cliente",
  ownerUserId: "responsável",
  amountCents: "valor",
  expectedCloseDate: "previsão de fechamento",
  description: "descrição",
};

/** Ficha do negócio: dados, etapa, empresa da carteira, comentários e histórico. */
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
  const [deal, setDeal] = useState<DealDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [comment, setComment] = useState("");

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

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const amount = String(f.get("amount") ?? "")
      .replace(/\./g, "")
      .replace(",", ".")
      .trim();
    await run(() =>
      api(`/deals/${dealId}`, {
        method: "PATCH",
        json: {
          title: f.get("title"),
          amountCents: amount ? Math.round(Number(amount) * 100) : null,
          expectedCloseDate: f.get("close") || null,
          description: String(f.get("description") ?? "").trim() || null,
          ...(members ? { ownerUserId: f.get("owner") || null } : {}),
        },
      }),
    );
  }

  const stageName = (id: unknown) => pipeline.stages.find((s) => s.id === id)?.name;
  // Negócio espelhado do Bitrix24: etapa e dados vêm do CRM; comentários continuam aqui
  const mirrored = deal?.source === "bitrix24";
  const canEdit = canManage && !mirrored;

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-ink/30" onClick={onClose}>
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Negócio"
        className="h-full w-full max-w-xl overflow-y-auto border-l border-ink bg-white p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <div className="text-[11px] font-medium uppercase tracking-[0.18em] text-ink-soft">Negócio</div>
            <h2 className="font-display text-xl font-medium">{deal?.title ?? "Carregando…"}</h2>
          </div>
          <button onClick={onClose} aria-label="Fechar" className="rounded-control p-1 hover:bg-track">
            <X size={18} />
          </button>
        </div>
        {err && <ErrorText>{err}</ErrorText>}
        {deal && (
          <div className="space-y-5">
            <div className="rounded-control border border-line bg-canvas p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Link
                  href={`/app/carteira/${deal.customerId}`}
                  className="inline-flex items-center gap-1.5 font-medium underline-offset-2 hover:underline"
                >
                  {deal.customerName} <ExternalLink size={13} aria-hidden />
                </Link>
                <HealthBadge value={deal.customerHealth} />
              </div>
              <div className="mt-1 text-xs text-ink-soft">
                Empresa da carteira. A saúde vem das análises das reuniões com este cliente.
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span
                className={`badge ${deal.status === "won" ? "badge-healthy" : deal.status === "lost" ? "badge-risk" : "badge-neutral"}`}
              >
                {STATUS[deal.status]}
              </span>
              <label className="flex items-center gap-2">
                <span className="text-ink-soft">Etapa</span>
                <select
                  className="rounded-control border border-line bg-white px-2 py-1.5"
                  value={deal.stageId}
                  disabled={!canEdit || deal.archived}
                  onChange={(e) =>
                    void run(() =>
                      api(`/deals/${dealId}/move`, {
                        json: { stageId: e.target.value, position: Date.now() / 1000 },
                      }),
                    )
                  }
                >
                  {pipeline.stages.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {mirrored && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-line px-3 py-2 text-xs text-ink-soft">
                <span>
                  Vem do Bitrix24: etapa, valor, previsão e responsável são atualizados pelo CRM
                  {deal.syncedAt &&
                    ` (última atualização ${new Date(deal.syncedAt).toLocaleString("pt-BR")})`}
                  .
                </span>
                {deal.externalUrl && (
                  <a
                    href={deal.externalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-ink underline-offset-2 hover:underline"
                  >
                    Abrir no Bitrix24 <ExternalLink size={12} aria-hidden />
                  </a>
                )}
              </div>
            )}

            <form key={deal.updatedAt} onSubmit={(e) => void save(e)} className="grid gap-3">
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
                    className="w-full rounded-control border border-ink-soft/50 bg-white px-3 py-2"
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
                  className="w-full rounded-control border border-ink-soft/50 bg-white px-3 py-2"
                />
              </label>
              {canEdit && (
                <div className="flex flex-wrap gap-2">
                  <Button type="submit">Salvar</Button>
                  <Button
                    type="button"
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
                </div>
              )}
            </form>

            <section>
              <h3 className="mb-2 flex items-center gap-2 text-sm font-medium">
                <MessageSquare size={15} /> Conversa e histórico
              </h3>
              {canManage && (
                <form
                  className="mb-3 flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!comment.trim()) return;
                    void run(async () => {
                      await api(`/deals/${dealId}/comments`, { json: { text: comment } });
                      setComment("");
                    });
                  }}
                >
                  <input
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                    placeholder="Escreva um comentário para o time"
                    className="flex-1 rounded-control border border-ink-soft/50 px-3 py-2 text-sm"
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
                    {ev.type === "created" && (
                      <p>Criou o negócio em {stageName(ev.data.stageId) ?? "uma etapa"}.</p>
                    )}
                    {ev.type === "moved" && (
                      <p>
                        Moveu de <b>{String(ev.data.fromName ?? "—")}</b> para{" "}
                        <b>{String(ev.data.toName ?? "—")}</b>.
                      </p>
                    )}
                    {ev.type === "updated" && (
                      <p>
                        Alterou{" "}
                        {((ev.data.fields as string[] | undefined) ?? [])
                          .map((f) => FIELDS[f] ?? f)
                          .join(", ")}
                        .
                      </p>
                    )}
                    {ev.type === "archived" && (
                      <p>
                        {ev.data.reason
                          ? `Saiu do quadro: ${String(ev.data.reason)}.`
                          : "Arquivou o negócio."}
                      </p>
                    )}
                    {ev.type === "restored" && <p>Restaurou o negócio.</p>}
                  </li>
                ))}
              </ol>
            </section>
            <p className="text-xs text-ink-soft">
              Criado em {new Date(deal.createdAt).toLocaleDateString("pt-BR")}
              {deal.amountCents != null && ` · ${formatBRL(deal.amountCents)}`}
            </p>
          </div>
        )}
      </aside>
    </div>
  );
}
