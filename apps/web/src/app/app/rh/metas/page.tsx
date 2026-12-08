"use client";

import type { EmployeeList, Goal } from "@sci/contracts";
import { Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { HBars, Panel } from "@/components/bi";
import { Kpi, Select } from "@/components/hr";
import { developable } from "@/components/hr-dev";
import { attainmentColor, GoalRow } from "@/components/hr-perf";
import { Button, Card, Empty, ErrorText, Input, PageHeader } from "@/components/ui";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import { useApi } from "@/lib/use-api";

const num = (v: FormDataEntryValue | null) => {
  const s = String(v ?? "").trim();
  return s ? Number(s.replace(/\./g, "").replace(",", ".")) : null;
};

export default function MetasPage() {
  const { can } = useSession();
  const [period, setPeriod] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const goals = useApi<Goal[]>(`/hr/goals${period ? `?period=${encodeURIComponent(period)}` : ""}`);
  const allGoals = useApi<Goal[]>("/hr/goals");
  const people = useApi<EmployeeList>("/hr/employees?limit=500");
  const candidates = developable(people.data, can("hr.employees.manage"));

  const list = goals.data ?? [];
  const periods = [...new Set((allGoals.data ?? []).map((g) => g.period))].sort().reverse();
  const mine = list.filter((g) => !g.canManage && g.canUpdateActual);
  const selfIds = new Set(mine.map((g) => g.id));
  const others = list.filter((g) => !selfIds.has(g.id));
  const measured = others.filter((g) => g.attainmentPct !== null);
  const avg = measured.length
    ? Math.round(measured.reduce((s, g) => s + g.attainmentPct!, 0) / measured.length)
    : null;
  const hit = measured.filter((g) => g.attainmentPct! >= 100).length;
  const low = measured.filter((g) => g.attainmentPct! < 70).length;

  // Atingimento médio por departamento (só para quem vê mais de um departamento).
  const byDept = new Map<string, number[]>();
  for (const g of measured) {
    const k = g.departmentName ?? "Sem departamento";
    byDept.set(k, [...(byDept.get(k) ?? []), g.attainmentPct!]);
  }
  const deptRows = [...byDept.entries()]
    .map(([name, xs]) => ({
      name,
      value: Math.round(xs.reduce((a, b) => a + b, 0) / xs.length),
      n: xs.length,
    }))
    .sort((a, b) => b.value - a.value);

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      await api("/hr/goals", {
        json: {
          employeeId: f.get("employeeId"),
          period: f.get("period"),
          indicator: f.get("indicator"),
          target: num(f.get("target")),
          actual: num(f.get("actual")),
        },
      });
      setCreating(false);
      setError(null);
      await Promise.all([goals.reload(), allGoals.reload()]);
    } catch (err) {
      setError((err as Error).message);
    }
  }
  const reload = () => void Promise.all([goals.reload(), allGoals.reload()]);

  return (
    <>
      <PageHeader
        title="Gestão de Metas"
        subtitle="Metas individuais com meta e realizado registrados. O atingimento é realizado ÷ meta; nada é projetado."
        actions={
          <div className="flex flex-wrap gap-2">
            {periods.length > 0 && (
              <select
                aria-label="Período"
                value={period}
                onChange={(e) => setPeriod(e.target.value)}
                className="rounded-control border border-line bg-white px-2.5 py-2 text-sm"
              >
                <option value="">Todos os períodos</option>
                {periods.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            )}
            {candidates.length > 0 && (
              <Button onClick={() => setCreating((v) => !v)}>
                <Plus size={16} /> Nova meta
              </Button>
            )}
          </div>
        }
      />
      {creating && (
        <Card className="mb-6">
          <form onSubmit={create} className="grid gap-3 sm:grid-cols-5 sm:items-end">
            <Select label="Colaborador" name="employeeId" required defaultValue="">
              <option value="" disabled>
                Selecione
              </option>
              {candidates.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.fullName}
                </option>
              ))}
            </Select>
            <Input
              label="Indicador"
              name="indicator"
              required
              maxLength={160}
              placeholder="Ex.: Retenção da carteira (%)"
            />
            <Input label="Período" name="period" required maxLength={40} defaultValue={periods[0] ?? ""} />
            <Input label="Meta" name="target" required inputMode="decimal" />
            <Input label="Realizado (opcional)" name="actual" inputMode="decimal" />
            <div className="sm:col-span-5">
              <Button type="submit">Salvar meta</Button>
            </div>
          </form>
        </Card>
      )}
      {(error || goals.error) && (
        <div className="mb-4">
          <ErrorText>{error ?? goals.error}</ErrorText>
        </div>
      )}

      {mine.length > 0 && (
        <Panel
          className="mb-5"
          title="Minhas metas"
          subtitle="Você atualiza o realizado; a meta é definida com o seu gestor."
        >
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-line text-left text-xs uppercase tracking-wide text-ink-soft">
                <tr>
                  <th className="py-2 pr-4 font-medium">Indicador</th>
                  <th className="py-2 pr-4 text-right font-medium">Meta</th>
                  <th className="py-2 pr-4 text-right font-medium">Realizado</th>
                  <th className="py-2 font-medium">Atingimento</th>
                </tr>
              </thead>
              <tbody>
                {mine.map((g) => (
                  <GoalRow key={g.id} goal={g} onSaved={reload} showEmployee={false} />
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      {others.length > 0 && (
        <>
          <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
            <Kpi
              label="Metas da equipe"
              value={others.length}
              tip="Metas ativas das pessoas que você acompanha."
            />
            <Kpi
              label="Atingimento médio"
              value={avg === null ? "—" : `${avg}%`}
              tone={avg === null ? "gray" : avg >= 100 ? "ok" : avg >= 70 ? "warn" : "bad"}
              tip="Média de realizado ÷ meta das metas com realizado registrado."
            />
            <Kpi label="Bateram a meta" value={hit} tone="ok" tip="Metas com atingimento de 100% ou mais." />
            <Kpi
              label="Abaixo de 70%"
              value={low}
              tone={low ? "bad" : "ok"}
              tip="Metas com atingimento menor que 70%."
            />
          </div>
          {deptRows.length > 1 && (
            <Panel className="mb-5" title="Atingimento médio por departamento">
              <HBars
                items={deptRows.map((d) => ({
                  key: d.name,
                  label: d.name,
                  value: d.value,
                  note: `${d.n} meta(s) · atingimento em %`,
                  color: attainmentColor(d.value),
                }))}
              />
            </Panel>
          )}
          <Panel title="Metas da equipe" subtitle="Ordenadas por pessoa">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b border-line text-left text-xs uppercase tracking-wide text-ink-soft">
                  <tr>
                    <th className="py-2 pr-4 font-medium">Pessoa</th>
                    <th className="py-2 pr-4 font-medium">Indicador</th>
                    <th className="py-2 pr-4 text-right font-medium">Meta</th>
                    <th className="py-2 pr-4 text-right font-medium">Realizado</th>
                    <th className="py-2 font-medium">Atingimento</th>
                  </tr>
                </thead>
                <tbody>
                  {others.map((g) => (
                    <GoalRow key={g.id} goal={g} onSaved={reload} showEmployee />
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        </>
      )}
      {goals.data && list.length === 0 && (
        <Empty title="Nenhuma meta neste período">
          {candidates.length
            ? "Defina a meta de alguém da sua equipe."
            : "Quando o seu gestor definir as suas metas, elas aparecem aqui."}
        </Empty>
      )}
    </>
  );
}
