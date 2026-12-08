"use client";

import {
  PLAN_STATUS_LABELS,
  PLAN_STATUSES,
  type Competency,
  type DevelopmentPlan,
  type EmployeeList,
} from "@sci/contracts";
import { Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Kpi, Select } from "@/components/hr";
import { developable, PlanCard } from "@/components/hr-dev";
import { Button, Card, Empty, ErrorText, Input, PageHeader } from "@/components/ui";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import { useApi } from "@/lib/use-api";

export default function PdiPage() {
  const { can } = useSession();
  const [status, setStatus] = useState("active");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const plans = useApi<DevelopmentPlan[]>(`/hr/development-plans${status ? `?status=${status}` : ""}`);
  const competencies = useApi<Competency[]>("/hr/competencies").data ?? [];
  const people = useApi<EmployeeList>("/hr/employees?limit=500");
  const candidates = developable(people.data, can("hr.employees.manage"));

  const list = plans.data ?? [];
  const actions = list.flatMap((p) => p.actions);
  const today = new Date().toISOString().slice(0, 10);
  const overdue = actions.filter(
    (a) => a.dueDate && a.dueDate < today && a.status !== "done" && a.status !== "cancelled",
  ).length;
  const avg = list.length ? Math.round(list.reduce((s, p) => s + p.progressPct, 0) / list.length) : null;

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      await api("/hr/development-plans", {
        json: { employeeId: f.get("employeeId"), title: f.get("title") },
      });
      setCreating(false);
      setError(null);
      setStatus("active");
      await plans.reload();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  function replace(p: DevelopmentPlan) {
    void plans.reload();
    return p;
  }

  return (
    <>
      <PageHeader
        title="PDI"
        subtitle="Planos de desenvolvimento individual. Cada ação pode virar uma tarefa no módulo Tarefas da pessoa, e o andamento fica sincronizado."
        actions={
          candidates.length > 0 && (
            <Button onClick={() => setCreating((v) => !v)}>
              <Plus size={16} /> Novo PDI
            </Button>
          )
        }
      />
      {creating && (
        <Card className="mb-6">
          <form onSubmit={create} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <Select label="Colaborador" name="employeeId" required defaultValue="">
              <option value="" disabled>
                Selecione
              </option>
              {candidates.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.fullName}
                  {e.departmentName ? ` · ${e.departmentName}` : ""}
                </option>
              ))}
            </Select>
            <Input label="Título" name="title" required maxLength={160} defaultValue="PDI 2027" />
            <Button type="submit">Criar PDI</Button>
          </form>
          <p className="mt-3 text-xs text-ink-soft">
            Só aparecem as pessoas da sua equipe (ou toda a empresa, para o RH com gestão de pessoas).
          </p>
        </Card>
      )}
      {error && (
        <div className="mb-4">
          <ErrorText>{error}</ErrorText>
        </div>
      )}
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label="PDIs" value={list.length} tip="PDIs no filtro atual, no seu escopo." />
        <Kpi label="Ações" value={actions.length} tip="Ações dos PDIs listados." />
        <Kpi
          label="Ações atrasadas"
          value={overdue}
          tone={overdue ? "bad" : "ok"}
          tip="Ações não concluídas com prazo vencido."
        />
        <Kpi
          label="Progresso médio"
          value={avg === null ? "—" : `${avg}%`}
          tone="ok"
          tip="Média do progresso dos PDIs listados (cada PDI é a média das suas ações não canceladas)."
        />
      </div>
      <div className="mb-4 flex flex-wrap gap-1">
        {[["", "Todos"], ...PLAN_STATUSES.map((s) => [s, PLAN_STATUS_LABELS[s]])].map(([v, l]) => (
          <button
            key={v}
            onClick={() => setStatus(v!)}
            className={`rounded-full px-3 py-1.5 text-[13px] ${status === v ? "bg-ink text-white" : "bg-white text-ink shadow-[inset_0_0_0_1px_rgba(16,24,64,.10)]"}`}
          >
            {l}
          </button>
        ))}
      </div>
      {plans.error && <ErrorText>{plans.error}</ErrorText>}
      {plans.data && list.length === 0 && (
        <Empty title="Nenhum PDI neste filtro">
          {candidates.length
            ? "Crie o PDI de alguém da sua equipe e adicione as ações combinadas."
            : "Quando o seu gestor ou o RH criar o seu PDI, ele aparece aqui."}
        </Empty>
      )}
      <div className="grid gap-4 xl:grid-cols-2">
        {list.map((p) => (
          <PlanCard key={p.id} plan={p} competencies={competencies} onChange={replace} />
        ))}
      </div>
    </>
  );
}
