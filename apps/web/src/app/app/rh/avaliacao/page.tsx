"use client";

import {
  REVIEW_STATUS_LABELS,
  REVIEW_STATUSES,
  type Competency,
  type Review,
  type ReviewCycle,
} from "@sci/contracts";
import Link from "next/link";
import { Lock, Plus } from "lucide-react";
import { Fragment, useEffect, useState, type FormEvent } from "react";
import { Panel } from "@/components/bi";
import { Kpi, orNull, Select } from "@/components/hr";
import { Textarea } from "@/components/hr-dev";
import { fmtScore, ReviewPill, ScoreBadge } from "@/components/hr-perf";
import { Button, Card, Empty, ErrorText, Input, PageHeader } from "@/components/ui";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import { useApi } from "@/lib/use-api";

const scoreOf = (v: FormDataEntryValue | null) => Number(String(v ?? "").replace(",", "."));

function ScoreInput({
  name,
  label,
  defaultValue,
}: {
  name: string;
  label: string;
  defaultValue?: number | null;
}) {
  return (
    <Input
      label={label}
      name={name}
      type="number"
      min={1}
      max={5}
      step={0.1}
      required
      defaultValue={defaultValue ?? undefined}
      placeholder="1,0 a 5,0"
    />
  );
}

function SelfReviewForm({ review, onSaved }: { review: Review; onSaved: () => void }) {
  const [error, setError] = useState<string | null>(null);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const score = scoreOf(f.get("score"));
    if (!window.confirm(`Enviar a sua autoavaliação com nota ${fmtScore(score)}?`)) return;
    try {
      await api(`/hr/reviews/${review.id}/self`, { json: { score, comment: orNull(f.get("comment")) } });
      setError(null);
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <form onSubmit={submit} className="mt-3 grid gap-3 rounded-xl bg-canvas p-4 sm:grid-cols-[160px_1fr]">
      <ScoreInput name="score" label="Sua nota (1 a 5)" defaultValue={review.selfScore} />
      <Textarea
        label="Comentário: entregas, aprendizados e o que precisa de apoio"
        name="comment"
        maxLength={3000}
        defaultValue={review.selfComment ?? ""}
      />
      <div className="sm:col-span-2">
        <Button type="submit">
          {review.selfScore === null ? "Enviar autoavaliação" : "Atualizar autoavaliação"}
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

function ManagerReviewForm({
  review,
  competencies,
  onSaved,
  onCancel,
}: {
  review: Review;
  competencies: Competency[];
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const score = scoreOf(f.get("score"));
    if (
      !window.confirm(
        `Concluir a avaliação de ${review.employeeName} com nota ${fmtScore(score)}? Depois de concluída ela fica visível para a pessoa e não pode ser alterada.`,
      )
    )
      return;
    try {
      await api(`/hr/reviews/${review.id}/manager`, {
        json: {
          score,
          highlightCompetencyId: orNull(f.get("highlight")),
          developCompetencyId: orNull(f.get("develop")),
          summary: f.get("summary"),
        },
      });
      setError(null);
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <form onSubmit={submit} className="grid gap-3 rounded-xl bg-canvas p-4 sm:grid-cols-3">
      <ScoreInput name="score" label="Nota do gestor (1 a 5)" />
      <Select label="Competência em destaque" name="highlight" defaultValue="">
        <option value="">Não informar</option>
        {competencies.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </Select>
      <Select label="Competência a desenvolver" name="develop" defaultValue="">
        <option value="">Não informar</option>
        {competencies.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </Select>
      <div className="sm:col-span-3">
        <Textarea
          label="Resumo da avaliação (fatos e exemplos observados no período)"
          name="summary"
          required
          maxLength={3000}
        />
      </div>
      <div className="flex gap-2 sm:col-span-3">
        <Button type="submit">Concluir avaliação</Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancelar
        </Button>
      </div>
      {error && (
        <div className="sm:col-span-3">
          <ErrorText>{error}</ErrorText>
        </div>
      )}
    </form>
  );
}

export default function AvaliacaoPage() {
  const { can } = useSession();
  const manage = can("hr.employees.manage");
  const cycles = useApi<ReviewCycle[]>("/hr/review-cycles");
  const [cycleId, setCycleId] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!cycleId && cycles.data?.length) setCycleId(cycles.data[0]!.id);
  }, [cycles.data, cycleId]);
  const params = new URLSearchParams();
  if (cycleId) params.set("cycleId", cycleId);
  if (status) params.set("status", status);
  const reviews = useApi<Review[]>(cycleId ? `/hr/reviews?${params}` : null);
  const competencies = useApi<Competency[]>("/hr/competencies").data ?? [];
  const cycle = cycles.data?.find((c) => c.id === cycleId) ?? null;
  const mine = (reviews.data ?? []).find((r) => r.relation === "self");
  const team = (reviews.data ?? []).filter((r) => r.relation !== "self");
  const toDo = team.filter((r) => r.canManagerReview).length;
  const completedTeam = team.filter((r) => r.status === "completed");
  const avg = (xs: (number | null)[]) => {
    const v = xs.filter((x): x is number => x !== null);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
  };

  async function reload() {
    await Promise.all([cycles.reload(), reviews.reload()]);
  }

  async function createCycle(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (!window.confirm(`Abrir o ciclo "${f.get("name")}" com uma avaliação para cada colaborador ativo?`))
      return;
    try {
      const r = await api<{ id: string }>("/hr/review-cycles", {
        json: { name: f.get("name"), startsOn: orNull(f.get("startsOn")), endsOn: orNull(f.get("endsOn")) },
      });
      setCreating(false);
      setError(null);
      setCycleId(r.id);
      await cycles.reload();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function setCycleStatus(s: "open" | "closed") {
    if (!cycle) return;
    const msg =
      s === "closed"
        ? `Encerrar o ciclo "${cycle.name}"? Avaliações não concluídas ficam como estão e não aceitam mais respostas.`
        : `Reabrir o ciclo "${cycle.name}"?`;
    if (!window.confirm(msg)) return;
    try {
      await api(`/hr/review-cycles/${cycle.id}`, { method: "PATCH", json: { status: s } });
      await reload();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <>
      <PageHeader
        title="Avaliação de Desempenho"
        subtitle="Ciclos com autoavaliação e avaliação do gestor. A pessoa vê a avaliação do gestor quando ela é concluída. Nenhuma nota é estimada."
        actions={
          manage && (
            <Button onClick={() => setCreating((v) => !v)}>
              <Plus size={16} /> Novo ciclo
            </Button>
          )
        }
      />
      {creating && (
        <Card className="mb-6">
          <form onSubmit={createCycle} className="grid gap-3 sm:grid-cols-4 sm:items-end">
            <Input
              label="Nome do ciclo"
              name="name"
              required
              maxLength={80}
              placeholder="Ex.: 2027 - 1º semestre"
            />
            <Input label="Início" name="startsOn" type="date" />
            <Input label="Fim" name="endsOn" type="date" />
            <Button type="submit">Abrir ciclo</Button>
          </form>
        </Card>
      )}
      {(error || cycles.error) && (
        <div className="mb-4">
          <ErrorText>{error ?? cycles.error}</ErrorText>
        </div>
      )}
      {cycles.data?.length === 0 && (
        <Empty title="Nenhum ciclo de avaliação">
          {manage ? "Abra o primeiro ciclo para começar." : "O RH ainda não abriu um ciclo de avaliação."}
        </Empty>
      )}

      {cycle && (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-2">
            {cycles.data?.map((c) => (
              <button
                key={c.id}
                onClick={() => setCycleId(c.id)}
                className={`rounded-full px-3 py-1.5 text-[13px] ${c.id === cycleId ? "bg-ink text-white" : "bg-white text-ink shadow-[inset_0_0_0_1px_rgba(16,24,64,.10)]"}`}
              >
                {c.name} · {c.status === "open" ? "aberto" : "encerrado"}
              </button>
            ))}
            {manage && (
              <Button
                variant="ghost"
                className="ml-auto"
                onClick={() => void setCycleStatus(cycle.status === "open" ? "closed" : "open")}
              >
                {cycle.status === "open" ? "Encerrar ciclo" : "Reabrir ciclo"}
              </Button>
            )}
          </div>

          <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
            <Kpi
              label="Avaliações no seu escopo"
              value={cycle.total}
              tip="Avaliações do ciclo que você pode ver."
            />
            <Kpi
              label="Autoavaliações enviadas"
              value={cycle.selfDone}
              tone="warn"
              tip="Pessoas que já enviaram a autoavaliação."
            />
            <Kpi
              label="Concluídas"
              value={cycle.total ? `${Math.round((cycle.completed / cycle.total) * 100)}%` : "—"}
              hint={`${cycle.completed} de ${cycle.total}`}
              tone="ok"
              tip="Avaliações concluídas pelo gestor."
            />
            <Kpi
              label={team.length ? "Aguardando você" : "Média do gestor"}
              value={team.length ? toDo : fmtScore(avg(completedTeam.map((r) => r.managerScore)))}
              tone={team.length && toDo ? "bad" : "blue"}
              tip={
                team.length
                  ? "Avaliações da sua equipe (ou da empresa, para o RH) que você pode concluir."
                  : "Média das notas do gestor nas avaliações concluídas."
              }
            />
          </div>

          {mine && (
            <Panel
              className="mb-5"
              title="Minha avaliação"
              subtitle={cycle.name}
              actions={<ReviewPill status={mine.status} />}
            >
              <div className="flex flex-wrap items-center gap-4 text-sm">
                <span className="flex items-center gap-2">
                  Autoavaliação <ScoreBadge value={mine.selfScore} />
                </span>
                <span className="flex items-center gap-2">
                  Gestor{" "}
                  {mine.status === "completed" ? (
                    <ScoreBadge value={mine.managerScore} />
                  ) : (
                    <span className="inline-flex items-center gap-1 text-xs text-ink-soft">
                      <Lock size={12} aria-hidden /> aparece quando o gestor concluir
                    </span>
                  )}
                </span>
                {mine.reviewerName && <span className="text-xs text-ink-soft">por {mine.reviewerName}</span>}
              </div>
              {mine.status === "completed" && (
                <div className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
                  {mine.highlightCompetency && (
                    <div className="rounded-lg bg-[#E6F9EF] px-3 py-2 text-[#00502A]">
                      Destaque: <b>{mine.highlightCompetency}</b>
                    </div>
                  )}
                  {mine.developCompetency && (
                    <div className="rounded-lg bg-[#FFF4DE] px-3 py-2 text-[#6B4100]">
                      A desenvolver: <b>{mine.developCompetency}</b>
                    </div>
                  )}
                  {mine.summary && <p className="text-ink sm:col-span-2">{mine.summary}</p>}
                </div>
              )}
              {mine.canSelfReview && <SelfReviewForm review={mine} onSaved={() => void reload()} />}
            </Panel>
          )}

          {(team.length > 0 || status) && (
            <Panel
              title={manage || can("hr.employees.read") ? "Avaliações da empresa" : "Avaliações da equipe"}
              subtitle="A diferença entre a autoavaliação e a nota do gestor é um bom ponto de partida para a conversa."
              actions={
                <select
                  aria-label="Situação"
                  value={status}
                  onChange={(e) => setStatus(e.target.value)}
                  className="rounded-control border border-line bg-white px-2.5 py-1.5 text-sm"
                >
                  <option value="">Todas as situações</option>
                  {REVIEW_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {REVIEW_STATUS_LABELS[s]}
                    </option>
                  ))}
                </select>
              }
            >
              {team.length === 0 && (
                <p className="text-sm text-ink-soft">Nenhuma avaliação nesta situação.</p>
              )}
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="border-b border-line text-left text-xs uppercase tracking-wide text-ink-soft">
                    <tr>
                      <th className="py-2 pr-4 font-medium">Pessoa</th>
                      <th className="py-2 pr-4 font-medium">Situação</th>
                      <th className="py-2 pr-4 font-medium">Auto</th>
                      <th className="py-2 pr-4 font-medium">Gestor</th>
                      <th className="py-2 pr-4 font-medium">Diferença</th>
                      <th className="py-2 font-medium" />
                    </tr>
                  </thead>
                  <tbody>
                    {team.map((r) => {
                      const gap =
                        r.selfScore !== null && r.managerScore !== null ? r.managerScore - r.selfScore : null;
                      return (
                        <Fragment key={r.id}>
                          <tr className="border-b border-line">
                            <td className="py-2.5 pr-4">
                              <Link
                                href={`/app/rh/colaboradores/${r.employeeId}`}
                                className="font-medium hover:text-brand"
                              >
                                {r.employeeName}
                              </Link>
                              <div className="text-xs text-ink-soft">
                                {[
                                  r.departmentName,
                                  r.developCompetency && `desenvolver: ${r.developCompetency}`,
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </div>
                            </td>
                            <td className="py-2.5 pr-4">
                              <ReviewPill status={r.status} />
                            </td>
                            <td className="py-2.5 pr-4">
                              <ScoreBadge value={r.selfScore} />
                            </td>
                            <td className="py-2.5 pr-4">
                              <ScoreBadge value={r.managerScore} />
                            </td>
                            <td className="py-2.5 pr-4 tabular-nums">
                              {gap === null ? (
                                "—"
                              ) : (
                                <span
                                  className={
                                    Math.abs(gap) >= 1 ? "font-semibold text-[#B45309]" : "text-ink-soft"
                                  }
                                >
                                  {gap > 0 ? "+" : ""}
                                  {fmtScore(gap)}
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 text-right">
                              {r.canManagerReview && (
                                <Button
                                  variant="ghost"
                                  className="!px-3 !py-1 !text-sm"
                                  onClick={() => setOpen(open === r.id ? null : r.id)}
                                >
                                  Avaliar
                                </Button>
                              )}
                            </td>
                          </tr>
                          {open === r.id && (
                            <tr>
                              <td colSpan={6} className="py-3">
                                {r.selfComment && (
                                  <p className="mb-2 text-sm text-ink-soft">
                                    Comentário da pessoa: “{r.selfComment}”
                                  </p>
                                )}
                                <ManagerReviewForm
                                  review={r}
                                  competencies={competencies}
                                  onCancel={() => setOpen(null)}
                                  onSaved={() => {
                                    setOpen(null);
                                    void reload();
                                  }}
                                />
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Panel>
          )}
          {!mine && team.length === 0 && !status && reviews.data && (
            <Empty title="Nenhuma avaliação sua neste ciclo">
              Quando o RH incluir você no ciclo, a sua autoavaliação aparece aqui.
            </Empty>
          )}
        </>
      )}
    </>
  );
}
