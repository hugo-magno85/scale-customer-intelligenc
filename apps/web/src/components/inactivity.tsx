"use client";

import { TOUCHPOINT_CHANNEL_LABELS, type ReportInactivity, type TouchpointChannel } from "@sci/contracts";
import { CalendarClock, PhoneOff, Target, UserX } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { BI, Empty, fmt1, fmtDate, fmtShare, HBars, Tip } from "@/components/bi";
import { HealthBadge } from "@/components/health";
import { formatBRL } from "@/lib/api";
import { useApi } from "@/lib/use-api";

const MEETING_LABELS: Record<string, string> = {
  google_meet: "Reunião · Google Meet",
  zoom: "Reunião · Zoom",
  teams: "Reunião · Teams",
  other: "Reunião",
};

/** Rótulo do canal do último contato (reunião gravada ou contato registrado). */
export function contactChannelLabel(source: string | null, channel: string | null) {
  if (!source || !channel) return "—";
  if (source === "meeting") return MEETING_LABELS[channel] ?? "Reunião";
  return TOUCHPOINT_CHANNEL_LABELS[channel as TouchpointChannel] ?? "Contato";
}

const days = (n: number | null) =>
  n === null ? "—" : `${fmt1(n).replace(/,0$/, "")} ${n === 1 ? "dia" : "dias"}`;

function Card({
  label,
  value,
  hint,
  tip,
  Icon,
  tone,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tip: string;
  Icon: typeof Target;
  tone: { color: string; ink: string; bg: string; ring: string };
}) {
  return (
    <div
      className="flex flex-col gap-2 rounded-[20px] p-4"
      style={{
        background: tone.bg,
        boxShadow: `inset 0 0 0 1px ${tone.ring}, 0 8px 24px -14px rgba(16,24,64,.16)`,
      }}
    >
      <div className="flex items-center gap-2.5">
        <span
          className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[11px] bg-white shadow-[0_1px_2px_rgba(16,24,64,.08)]"
          style={{ color: tone.color }}
        >
          <Icon size={18} aria-hidden />
        </span>
        <span className="text-xs font-bold" style={{ color: tone.ink }}>
          {label}
        </span>
        <span className="ml-auto">
          <Tip text={tip} />
        </span>
      </div>
      <div className="flex flex-1 flex-col items-center justify-center gap-1.5 py-1 text-center">
        <div
          className="font-[Inter_Tight,Inter,sans-serif] text-[30px] font-bold leading-none tracking-[-0.03em]"
          style={{ color: tone.ink }}
        >
          {value}
        </div>
        {hint && (
          <span className="inline-flex rounded-full bg-white/85 px-2 py-0.5 text-[11px] font-bold text-[#4A5068]">
            {hint}
          </span>
        )}
      </div>
    </div>
  );
}

const TONE = {
  ok: { color: "#00BF63", ink: "#00502A", bg: "#E6F9EF", ring: "#B8EDD0" },
  bad: { color: "#E5485D", ink: "#7A0F20", bg: "#FDECEE", ring: "#F7C4CB" },
  warn: { color: "#F59E0B", ink: "#6B4100", bg: "#FFF4DE", ring: "#FBDDA0" },
  blue: { color: "#2B47FF", ink: "#111633", bg: "#EEF1FF", ring: "#D3DAFF" },
};

/** Média de dias sem contato nos últimos 6 meses, com a linha da meta. */
function Trend({ data }: { data: ReportInactivity }) {
  const pts = data.series;
  const W = 520;
  const H = 170;
  const pad = { l: 34, r: 8, t: 12, b: 26 };
  const max = Math.max(data.goalDays * 1.4, ...pts.map((p) => p.avgDaysInactive ?? 0));
  const y = (v: number) => pad.t + (1 - v / max) * (H - pad.t - pad.b);
  const bw = (W - pad.l - pad.r) / pts.length;
  const label = (d: string, i: number) =>
    i === pts.length - 1 ? "hoje" : `${d.slice(5, 7)}/${d.slice(2, 4)}`;
  if (pts.every((p) => p.avgDaysInactive === null)) return <Empty title="Sem clientes ativos no período" />;
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="h-auto w-full"
      role="img"
      aria-label="Média de dias sem contato por mês, com a meta"
    >
      {[0, data.goalDays, Math.round(max)].map((v) => (
        <text key={v} x={pad.l - 6} y={y(v) + 4} textAnchor="end" fontSize="10" fill="#4A5068">
          {v}
        </text>
      ))}
      {pts.map((p, i) => {
        const v = p.avgDaysInactive;
        const x = pad.l + i * bw + bw * 0.2;
        const over = v !== null && v > data.goalDays;
        return (
          <g key={p.date}>
            {v !== null && (
              <rect
                x={x}
                y={y(v)}
                width={bw * 0.6}
                height={Math.max(1, y(0) - y(v))}
                rx="6"
                fill={over ? BI.red : BI.green}
                opacity={i === pts.length - 1 ? 1 : 0.75}
              >
                <title>{`${label(p.date, i)}: média ${days(v)} · ${p.overGoal} acima da meta`}</title>
              </rect>
            )}
            {v !== null && (
              <text
                x={x + bw * 0.3}
                y={y(v) - 4}
                textAnchor="middle"
                fontSize="10"
                fontWeight="600"
                fill="#111633"
              >
                {fmt1(v).replace(/,0$/, "")}
              </text>
            )}
            <text x={x + bw * 0.3} y={H - 8} textAnchor="middle" fontSize="10" fill="#4A5068">
              {label(p.date, i)}
            </text>
          </g>
        );
      })}
      <line
        x1={pad.l}
        x2={W - pad.r}
        y1={y(data.goalDays)}
        y2={y(data.goalDays)}
        stroke="#111633"
        strokeDasharray="5 4"
        strokeWidth="1.2"
      />
      <text x={pad.l + 4} y={y(data.goalDays) - 5} fontSize="10" fontWeight="700" fill="#111633">
        meta {data.goalDays} dias
      </text>
    </svg>
  );
}

const panel =
  "min-w-0 rounded-[20px] bg-white p-5 shadow-[0_1px_2px_rgba(16,24,64,.05),0_8px_24px_-12px_rgba(16,24,64,.14)]";

/** Seção do dashboard: tempo médio sem contato e clientes acima da meta. */
export function InactivitySection({ query }: { query: string }) {
  const { data, error } = useApi<ReportInactivity>(`/reports/inactivity?${query}`);
  return (
    <section aria-label="Contato com a carteira" className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-2.5">
        <span className="text-[13px] font-bold uppercase tracking-[.08em] text-[#4A5068]">
          Contato com a carteira
        </span>
        <span className="h-px flex-1 bg-[#DCE1EE]" />
        {data && (
          <span className="text-[13px] font-semibold text-[#4A5068]">
            Meta: contato a cada {data.goalDays} dias · posição em {fmtDate(data.asOf)}
          </span>
        )}
      </div>
      {error && <div className="rounded-[20px] bg-white p-5 text-sm text-bi-red">{error}</div>}
      {!data && !error && <div className="h-40 animate-pulse rounded-[20px] bg-white/70" />}
      {data && data.activeCustomers === 0 && (
        <Empty title="Nenhum cliente ativo neste filtro">
          Cadastre clientes na Carteira para medir o contato.
        </Empty>
      )}
      {data && data.activeCustomers > 0 && <Body data={data} />}
    </section>
  );
}

function Body({ data }: { data: ReportInactivity }) {
  const avgOver = data.avgDaysInactive !== null && data.avgDaysInactive > data.goalDays;
  const late = data.customers.filter((c) => c.overGoal).slice(0, 10);
  return (
    <>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(210px,1fr))] gap-[18px]">
        <Card
          label="Tempo médio sem contato"
          value={days(data.avgDaysInactive)}
          hint={
            data.avgDaysInactive === null
              ? "sem dados"
              : avgOver
                ? `${fmt1(data.avgDaysInactive - data.goalDays).replace(/,0$/, "")} acima da meta`
                : "dentro da meta"
          }
          Icon={CalendarClock}
          tone={avgOver ? TONE.bad : TONE.ok}
          tip={`Média de dias desde o último contato de cada cliente ativo (reunião realizada ou contato registrado). Quem nunca foi contatado conta desde o início da relação. Mediana: ${days(data.medianDaysInactive)}.`}
        />
        <Card
          label={`Acima da meta (${data.goalDays} dias)`}
          value={data.overGoal}
          hint={
            data.overGoalShare === null
              ? undefined
              : `${fmtShare(data.overGoalShare)} da carteira${data.overGoalMrrCents ? ` · ${formatBRL(data.overGoalMrrCents)}/mês` : ""}`
          }
          Icon={PhoneOff}
          tone={data.overGoal ? TONE.bad : TONE.ok}
          tip={`Clientes ativos sem contato há mais de ${data.goalDays} dias. A receita mostrada é a soma do MRR desses clientes (só dos que têm MRR cadastrado).`}
        />
        <Card
          label="Nunca contatados"
          value={data.neverContacted}
          hint={`de ${data.activeCustomers} clientes ativos`}
          Icon={UserX}
          tone={data.neverContacted ? TONE.warn : TONE.ok}
          tip="Clientes ativos sem nenhuma reunião realizada nem contato registrado. Todo cliente precisa ser contatado."
        />
        <Card
          label="Dentro da meta"
          value={data.withinGoal}
          hint={`${fmtShare(data.withinGoal / data.activeCustomers)} da carteira`}
          Icon={Target}
          tone={TONE.blue}
          tip={`Clientes ativos com contato nos últimos ${data.goalDays} dias.`}
        />
      </div>

      <div className="flex flex-wrap gap-[18px]">
        <section className={`${panel} flex-[999_1_480px]`}>
          <div className="mb-3 text-[13px] font-semibold text-[#4A5068]">
            Média de dias sem contato · últimos 6 meses
          </div>
          <Trend data={data} />
          <p className="mt-2 text-[11px] text-ink-soft">
            Cada mês mostra a situação no último dia dele, para os clientes ativos hoje cuja relação já tinha
            começado.
          </p>
        </section>
        <section className={`${panel} flex-[1_1_320px]`}>
          <div className="mb-3 text-[13px] font-semibold text-[#4A5068]">Dias sem contato</div>
          <HBars
            items={data.buckets.map((b) => ({
              key: b.key,
              label: b.label,
              value: b.customers,
              color: b.min > data.goalDays ? (b.key === "over" ? BI.orange : BI.red) : BI.green,
            }))}
          />
        </section>
      </div>

      <div className="flex flex-wrap gap-[18px]">
        <section className={`${panel} flex-[999_1_560px]`}>
          <div className="mb-3 flex items-baseline justify-between gap-2">
            <span className="text-[13px] font-semibold text-[#4A5068]">Clientes acima da meta</span>
            {data.overGoal > late.length && (
              <span className="text-[11px] text-ink-soft">
                mostrando {late.length} de {data.overGoal}, do mais antigo
              </span>
            )}
          </div>
          {late.length === 0 ? (
            <Empty title="Todos os clientes dentro da meta">
              Nenhum cliente ativo passou de {data.goalDays} dias sem contato.
            </Empty>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-sm">
                <thead>
                  <tr className="text-left text-[11px] uppercase tracking-wide text-ink-soft">
                    <th className="pb-2 pr-3 font-medium">Cliente</th>
                    <th className="pb-2 pr-3 font-medium">Último contato</th>
                    <th className="pb-2 pr-3 font-medium">Canal</th>
                    <th className="pb-2 pr-3 text-right font-medium">Sem contato</th>
                    <th className="pb-2 font-medium">Responsável</th>
                  </tr>
                </thead>
                <tbody>
                  {late.map((c) => (
                    <tr key={c.id} className="border-t border-line/60">
                      <td className="py-2 pr-3">
                        <Link
                          href={`/app/carteira/${c.id}`}
                          className="font-medium text-[#111633] hover:text-[#2B47FF]"
                        >
                          {c.name}
                        </Link>
                        {c.healthClass && (
                          <span className="ml-2 align-middle">
                            <HealthBadge value={c.healthClass} />
                          </span>
                        )}
                      </td>
                      <td className="py-2 pr-3 tabular-nums">
                        {c.neverContacted ? (
                          <span className="font-semibold text-[#B45309]">Nunca</span>
                        ) : (
                          fmtDate(c.lastContactAt)
                        )}
                      </td>
                      <td className="py-2 pr-3 text-ink-soft">
                        {contactChannelLabel(c.lastContactSource, c.lastContactChannel)}
                      </td>
                      <td className="py-2 pr-3 text-right font-semibold tabular-nums text-[#B3122E]">
                        {days(c.daysInactive)}
                      </td>
                      <td className="py-2 text-ink-soft">{c.ownerName ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <section className={`${panel} flex-[1_1_320px]`}>
          <div className="mb-3 text-[13px] font-semibold text-[#4A5068]">Por responsável</div>
          <ul className="space-y-2.5">
            {data.byOwner.map((o) => (
              <li key={o.ownerUserId ?? "none"} className="flex items-center justify-between gap-3 text-sm">
                <span className="min-w-0 truncate">{o.ownerName ?? "Sem responsável"}</span>
                <span className="shrink-0 text-right tabular-nums">
                  <span
                    className="font-semibold"
                    style={{ color: (o.avgDaysInactive ?? 0) > data.goalDays ? BI.red : "#111633" }}
                  >
                    {days(o.avgDaysInactive)}
                  </span>
                  <span className="ml-2 text-[11px] text-ink-soft">
                    {o.overGoal}/{o.customers} acima
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}
