"use client";

import {
  BEHAVIORAL_DISCLAIMER,
  BEHAVIORAL_QUESTIONS,
  DISC_FACTORS,
  DISC_LABELS,
  type BehavioralProfile,
  type BehavioralTeam,
  type HrMe,
} from "@sci/contracts";
import Link from "next/link";
import { Info, Lock } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Panel } from "@/components/bi";
import { DISC_COLOR, DiscBars, Predominant } from "@/components/hr-dev";
import { fmtDay } from "@/components/hr";
import { Button, Empty, ErrorText, PageHeader } from "@/components/ui";
import { api } from "@/lib/api";
import { useApi } from "@/lib/use-api";

const SCALE = [
  { v: 1, label: "Discordo totalmente" },
  { v: 2, label: "Discordo" },
  { v: 3, label: "Neutro" },
  { v: 4, label: "Concordo" },
  { v: 5, label: "Concordo totalmente" },
];

export default function PerfilComportamentalPage() {
  const me = useApi<HrMe>("/hr/me");
  const mine = useApi<{ hasRecord: boolean; profile: BehavioralProfile | null }>("/hr/behavioral/me");
  const team = useApi<BehavioralTeam>("/hr/behavioral/team");
  const [answering, setAnswering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [answers, setAnswers] = useState<Record<string, number>>({});

  const profile = mine.data?.profile ?? null;
  const others = (team.data?.profiles ?? []).filter((p) => p.employeeId !== me.data?.employee?.id);
  const answered = Object.keys(answers).length;

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const share = new FormData(e.currentTarget).get("share") === "on";
    if (answered < BEHAVIORAL_QUESTIONS.length) return setError("Responda todas as afirmações.");
    setBusy(true);
    try {
      await api("/hr/behavioral/me", { json: { answers, shareWithManager: share } });
      setAnswering(false);
      setAnswers({});
      setError(null);
      await Promise.all([mine.reload(), team.reload()]);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function toggleShare(shared: boolean) {
    const msg = shared
      ? "Compartilhar o seu perfil comportamental com a sua cadeia de gestão?"
      : "Deixar de compartilhar o seu perfil com a sua cadeia de gestão?";
    if (!window.confirm(msg)) return;
    try {
      await api("/hr/behavioral/me/share", { method: "PUT", json: { shared } });
      await mine.reload();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  // Distribuição pelo fator predominante (empates contam para cada letra).
  const dist = Object.fromEntries(DISC_FACTORS.map((f) => [f, 0])) as Record<string, number>;
  for (const p of others) for (const f of p.predominant) dist[f] = (dist[f] ?? 0) + 1;

  return (
    <>
      <PageHeader
        title="Perfil comportamental"
        subtitle="Questionário próprio do SCI, inspirado nos quatro fatores DISC, para autoconhecimento e conversas de desenvolvimento."
      />
      <div className="mb-5 flex gap-2 rounded-xl border border-[#FBDDA0] bg-[#FFF4DE] px-4 py-3 text-sm text-[#6B4100]">
        <Info size={18} className="mt-0.5 shrink-0" aria-hidden />
        <p>{BEHAVIORAL_DISCLAIMER}</p>
      </div>
      {error && (
        <div className="mb-4">
          <ErrorText>{error}</ErrorText>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel
          title="Meu perfil"
          subtitle={
            profile
              ? `${profile.source === "imported" ? "Importado da base da empresa" : "Respondido por você"} em ${fmtDay(profile.assessedAt)}`
              : undefined
          }
          actions={
            mine.data?.hasRecord &&
            !answering && (
              <Button variant="ghost" onClick={() => setAnswering(true)}>
                {profile ? "Responder novamente" : "Responder agora"}
              </Button>
            )
          }
        >
          {mine.data && !mine.data.hasRecord && (
            <Empty title="Você ainda não tem ficha no RH">Peça ao RH para cadastrar a sua ficha.</Empty>
          )}
          {mine.data?.hasRecord && !profile && !answering && (
            <Empty title="Você ainda não respondeu">
              São 24 afirmações, cerca de 5 minutos. Só você vê o resultado, a menos que decida compartilhar.
            </Empty>
          )}
          {profile && !answering && (
            <>
              <div className="mb-4 flex items-center gap-3">
                <Predominant value={profile.predominant} />
                <span className="text-sm text-ink-soft">
                  Fator(es) mais presente(s):{" "}
                  {profile.predominant
                    .split("")
                    .map((f) => DISC_LABELS[f as keyof typeof DISC_LABELS].name)
                    .join(" e ")}
                </span>
              </div>
              <DiscBars p={profile} />
              <label className="mt-5 flex items-center gap-2 rounded-xl bg-canvas px-3 py-2.5 text-sm">
                <input
                  type="checkbox"
                  checked={profile.sharedWithManager}
                  onChange={(e) => void toggleShare(e.target.checked)}
                />
                Compartilhar com a minha cadeia de gestão
                <Lock size={14} className="ml-auto text-ink-soft" aria-hidden />
              </label>
              <p className="mt-2 text-xs text-ink-soft">
                O RH autorizado pode consultar os perfis da empresa; toda consulta fica registrada na
                auditoria.
              </p>
            </>
          )}
          {answering && (
            <form onSubmit={submit}>
              <p className="mb-3 text-sm text-ink-soft">
                Responda pensando em como você costuma agir no trabalho, não em como gostaria de agir. Não há
                respostas certas.
              </p>
              <ol className="space-y-3">
                {BEHAVIORAL_QUESTIONS.map((q, i) => (
                  <li key={q.id} className="rounded-xl bg-canvas p-3">
                    <p className="text-sm">
                      <b className="mr-1 tabular-nums text-ink-soft">{i + 1}.</b>
                      {q.text}
                    </p>
                    <div role="radiogroup" aria-label={q.text} className="mt-2 flex flex-wrap gap-1.5">
                      {SCALE.map((s) => (
                        <label
                          key={s.v}
                          className={`cursor-pointer rounded-full px-2.5 py-1 text-xs transition ${
                            answers[q.id] === s.v ? "bg-ink text-white" : "bg-white text-ink hover:bg-track"
                          }`}
                        >
                          <input
                            type="radio"
                            name={q.id}
                            value={s.v}
                            className="sr-only"
                            checked={answers[q.id] === s.v}
                            onChange={() => setAnswers((a) => ({ ...a, [q.id]: s.v }))}
                          />
                          {s.label}
                        </label>
                      ))}
                    </div>
                  </li>
                ))}
              </ol>
              <label className="mt-4 flex items-center gap-2 text-sm">
                <input type="checkbox" name="share" defaultChecked={profile?.sharedWithManager ?? false} />
                Compartilhar o resultado com a minha cadeia de gestão
              </label>
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <Button type="submit" disabled={busy || answered < BEHAVIORAL_QUESTIONS.length}>
                  Ver meu resultado
                </Button>
                <Button type="button" variant="ghost" onClick={() => setAnswering(false)}>
                  Cancelar
                </Button>
                <span className="text-xs text-ink-soft">
                  {answered} de {BEHAVIORAL_QUESTIONS.length} respondidas
                </span>
              </div>
            </form>
          )}
        </Panel>

        <Panel
          title="Como ler o resultado"
          subtitle="Todo mundo tem os quatro fatores; o que muda é a intensidade de cada um"
        >
          <ul className="space-y-3">
            {DISC_FACTORS.map((f) => (
              <li key={f} className="flex gap-3">
                <span
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg font-bold text-white"
                  style={{ background: DISC_COLOR[f] }}
                >
                  {f}
                </span>
                <div className="text-sm">
                  <b>{DISC_LABELS[f].name}</b>
                  <div className="text-ink-soft">{DISC_LABELS[f].summary}</div>
                </div>
              </li>
            ))}
          </ul>
          <p className="mt-4 text-xs text-ink-soft">
            Use o resultado para combinar formas de trabalhar e conversar. Ele não mede competência,
            desempenho nem potencial.
          </p>
        </Panel>
      </div>

      {(others.length > 0 || (team.data?.notVisible ?? 0) > 0) && (
        <Panel
          className="mt-5"
          title="Perfis da equipe"
          subtitle={
            (team.data?.notVisible ?? 0) > 0
              ? `${team.data!.notVisible} pessoa(s) respondeu(ram) e não compartilhou(aram); os percentuais delas não aparecem.`
              : "Somente perfis que as pessoas compartilharam (ou, para o RH autorizado, todos)."
          }
        >
          <div className="mb-4 flex flex-wrap gap-2">
            {DISC_FACTORS.map((f) => (
              <span
                key={f}
                className="inline-flex items-center gap-1.5 rounded-full bg-canvas px-3 py-1 text-xs"
              >
                <b style={{ color: DISC_COLOR[f] }}>{f}</b> predominante em {dist[f]} perfil(is)
              </span>
            ))}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-line text-left text-xs uppercase tracking-wide text-ink-soft">
                <tr>
                  <th className="py-2 pr-4 font-medium">Pessoa</th>
                  <th className="py-2 pr-4 font-medium">Predominante</th>
                  <th className="py-2 pr-4 font-medium">D · I · S · C</th>
                  <th className="py-2 font-medium">Data</th>
                </tr>
              </thead>
              <tbody>
                {others.map((p) => (
                  <tr key={p.id} className="border-b border-line last:border-0">
                    <td className="py-2 pr-4">
                      <Link
                        href={`/app/rh/colaboradores/${p.employeeId}`}
                        className="font-medium hover:text-brand"
                      >
                        {p.employeeName}
                      </Link>
                    </td>
                    <td className="py-2 pr-4">
                      <Predominant value={p.predominant} />
                    </td>
                    <td className="py-2 pr-4">
                      <div className="flex items-center gap-2">
                        <DiscBars p={p} compact />
                        <span className="whitespace-nowrap text-xs tabular-nums text-ink-soft">
                          {p.d} · {p.i} · {p.s} · {p.c}
                        </span>
                      </div>
                    </td>
                    <td className="py-2 text-ink-soft">{fmtDay(p.assessedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
    </>
  );
}
