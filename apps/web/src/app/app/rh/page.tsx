"use client";

import { EMPLOYMENT_TYPE_LABELS, type HrDashboard, type HrMe } from "@sci/contracts";
import Link from "next/link";
import { ArrowRight, UserRound } from "lucide-react";
import { BI, Empty, fmt1, HBars, Panel } from "@/components/bi";
import { Kpi } from "@/components/hr";
import { ErrorText, PageHeader } from "@/components/ui";
import { useSession } from "@/lib/session";
import { useApi } from "@/lib/use-api";

const SCOPE_TEXT = {
  all: "Toda a empresa",
  team: "Você e a sua equipe (direta e indireta)",
  self: "Somente a sua ficha",
} as const;

export default function HrDashboardPage() {
  const { can } = useSession();
  const { data, error } = useApi<HrDashboard>("/hr/dashboard");
  const me = useApi<HrMe>("/hr/me").data;
  const manage = can("hr.employees.manage");

  return (
    <>
      <PageHeader
        title="Dashboard RH"
        subtitle={
          data ? `${SCOPE_TEXT[data.scope]}. Indicadores calculados só com o que está registrado.` : undefined
        }
        actions={
          me?.employee && (
            <Link
              href={`/app/rh/colaboradores/${me.employee.id}`}
              className="inline-flex items-center gap-1.5 rounded-control border border-ink px-3 py-1.5 text-sm hover:bg-ink hover:text-white"
            >
              <UserRound size={15} /> Minha ficha
            </Link>
          )
        }
      />
      {error && <ErrorText>{error}</ErrorText>}
      {me && !me.employee && !can("hr.employees.read") && (
        <Empty title="Você ainda não tem ficha no RH">
          Peça ao RH da sua empresa para cadastrar a sua ficha e vinculá-la ao seu usuário.
        </Empty>
      )}
      {data && data.headcount === 0 && data.scope === "all" && (
        <Empty title="Nenhum colaborador cadastrado">
          {manage ? (
            <>
              Comece pelos{" "}
              <Link href="/app/rh/cargos" className="underline">
                departamentos e cargos
              </Link>{" "}
              e depois cadastre os{" "}
              <Link href="/app/rh/colaboradores" className="underline">
                colaboradores
              </Link>
              , vinculando cada um ao usuário que já existe no sistema.
            </>
          ) : (
            "Quando o RH cadastrar os colaboradores, os indicadores aparecem aqui."
          )}
        </Empty>
      )}
      {data && data.headcount > 0 && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
            <Kpi
              label="Quadro ativo"
              value={data.headcount}
              hint={data.onLeave ? `${data.onLeave} afastado(s)` : "ninguém afastado"}
              tip="Colaboradores com situação Ativo ou Afastado no seu escopo."
            />
            <Kpi
              label="Admissões (90 dias)"
              value={data.hiresLast90d}
              tone="ok"
              tip="Colaboradores com data de admissão nos últimos 90 dias."
            />
            <Kpi
              label="Desligamentos (12 meses)"
              value={data.terminationsLast12m}
              tone={data.terminationsLast12m ? "warn" : "gray"}
              tip="Colaboradores com data de desligamento nos últimos 12 meses."
            />
            <Kpi
              label="Turnover (12 meses)"
              value={data.turnover12m === null ? "—" : `${fmt1(data.turnover12m * 100)}%`}
              tone={data.turnover12m && data.turnover12m > 0.2 ? "bad" : "gray"}
              tip="Desligamentos nos últimos 12 meses ÷ média do quadro (há 12 meses e hoje). Sem quadro, não é calculado."
            />
            <Kpi
              label="Tempo médio de casa"
              value={data.avgTenureMonths === null ? "—" : `${fmt1(data.avgTenureMonths / 12)} a`}
              hint={
                data.avgTenureMonths === null
                  ? "sem datas de admissão"
                  : `${fmt1(data.avgTenureMonths)} meses`
              }
              tone="blue"
              tip="Média, em anos, desde a admissão dos colaboradores ativos que têm data de admissão."
            />
            <Kpi
              label="Sem gestor"
              value={data.withoutManager}
              hint="inclui quem está no topo"
              tone={data.withoutManager ? "warn" : "ok"}
              tip="Colaboradores ativos sem gestor definido. O gestor define quem enxerga cada ficha."
            />
          </div>

          <div className="grid gap-5 lg:grid-cols-3">
            <Panel title="Quadro por departamento" subtitle="Colaboradores ativos e afastados">
              <HBars
                items={data.byDepartment.map((d) => ({ key: d.id ?? "none", label: d.name, value: d.count }))}
              />
            </Panel>
            <Panel title="Tempo de casa" subtitle="Distribuição desde a admissão">
              <HBars
                color={BI.green}
                items={data.tenureBuckets.map((b) => ({
                  key: b.label,
                  label: b.label,
                  value: b.count,
                  color: b.label === "Sem data de admissão" ? BI.gray : undefined,
                }))}
              />
            </Panel>
            <Panel title="Tipo de contratação">
              <HBars
                color={BI.orange}
                items={data.byEmploymentType.map((t) => ({
                  key: t.type ?? "none",
                  label: t.type ? EMPLOYMENT_TYPE_LABELS[t.type] : "Não informado",
                  value: t.count,
                  color: t.type ? undefined : BI.gray,
                }))}
              />
            </Panel>
          </div>

          {data.scope === "all" && (
            <Panel
              title="Qualidade do cadastro"
              subtitle="Pendências que limitam os próximos módulos (avaliações, PDI, tarefas e IA)"
            >
              <ul className="grid gap-3 sm:grid-cols-3">
                {[
                  {
                    n: data.withoutUser,
                    t: "sem usuário vinculado",
                    d: "Sem o vínculo, as tarefas e atividades da pessoa no SCI não aparecem na ficha.",
                  },
                  {
                    n: data.withoutManager,
                    t: "sem gestor",
                    d: "O gestor enxerga a ficha e a equipe; sem ele, só o RH vê.",
                  },
                  {
                    n: data.withoutPosition,
                    t: "sem cargo",
                    d: "O cargo define as competências esperadas da pessoa.",
                  },
                ].map((x) => (
                  <li key={x.t} className="rounded-xl border border-line/70 bg-white/70 p-3.5">
                    <div className="text-sm">
                      <span className="text-xl font-semibold tabular-nums">{x.n}</span> {x.t}
                    </div>
                    <p className="mt-1 text-xs text-ink-soft">{x.d}</p>
                  </li>
                ))}
              </ul>
              <Link
                href="/app/rh/colaboradores"
                className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-ink hover:underline"
              >
                Ver colaboradores <ArrowRight size={14} />
              </Link>
            </Panel>
          )}
        </div>
      )}
    </>
  );
}
