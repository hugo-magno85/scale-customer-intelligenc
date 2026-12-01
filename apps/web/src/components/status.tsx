import type { PlaybookVersionStatus } from "@sci/contracts";

const MAP: Record<PlaybookVersionStatus, { label: string; cls: string }> = {
  processing: { label: "Processando", cls: "badge-attention" },
  failed: { label: "Falhou", cls: "badge-risk" },
  draft: { label: "Rascunho", cls: "badge-neutral" },
  in_review: { label: "Em revisão", cls: "badge-attention" },
  approved: { label: "Aprovada", cls: "badge-neutral" },
  published: { label: "Publicada", cls: "badge-healthy" },
  archived: { label: "Arquivada", cls: "badge-neutral opacity-60" },
};

export function VersionStatus({ status }: { status: PlaybookVersionStatus | null }) {
  if (!status) return <span className="text-xs text-ink-soft">Sem versões</span>;
  const s = MAP[status];
  return <span className={`badge ${s.cls}`}>{s.label}</span>;
}
