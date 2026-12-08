"use client";

import {
  EMPLOYEE_EVENT_LABELS,
  EMPLOYEE_STATUS_LABELS,
  EMPLOYMENT_TYPE_LABELS,
  WORK_MODE_LABELS,
  type Employee,
  type EmployeeEvent,
  type EmployeeList,
  type EmployeeStatus,
  type EmployeeDevelopment,
  type EmployeePerformance,
  type EmployeeTimeline,
} from "@sci/contracts";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Pencil } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Panel } from "@/components/bi";
import { EmployeeForm } from "@/components/hr-employee-form";
import { BehavioralPanel, DevelopmentSection } from "@/components/hr-employee-dev";
import { PerformanceSection } from "@/components/hr-perf";
import { fmtDay, Kpi, StatusPill, tenure } from "@/components/hr";
import { Button, Card, Empty, ErrorText, PageHeader } from "@/components/ui";
import { useSession } from "@/lib/session";
import { useApi } from "@/lib/use-api";

const TASK_STATUS = {
  pending: "Pendente",
  in_progress: "Em andamento",
  done: "Concluída",
  cancelled: "Cancelada",
};
const PRIORITY = { high: "Alta", medium: "Média", low: "Baixa" };

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-[11px] font-medium uppercase tracking-wide text-ink-soft">{label}</dt>
      <dd className="mt-0.5 text-sm">{children || "—"}</dd>
    </div>
  );
}

function eventText(e: EmployeeEvent) {
  const d = e.details as { from?: string | null; to?: string | null; status?: string };
  const st = (v: unknown) => EMPLOYEE_STATUS_LABELS[v as EmployeeStatus] ?? String(v ?? "—");
  if (e.type === "status_changed") return `${st(d.from)} → ${st(d.to)}`;
  if (e.type === "created") return `Situação inicial: ${st(d.status)}`;
  if (e.type === "user_linked" || e.type === "user_unlinked") return null;
  return `${d.from ?? "nenhum"} → ${d.to ?? "nenhum"}`;
}

export default function EmployeePage() {
  const { id } = useParams<{ id: string }>();
  const { can } = useSession();
  const [editing, setEditing] = useState(false);
  const { data: emp, error, reload } = useApi<Employee>(`/hr/employees/${id}`);
  const timeline = useApi<EmployeeTimeline>(`/hr/employees/${id}/timeline`);
  const dev = useApi<EmployeeDevelopment>(`/hr/employees/${id}/development`);
  const perf = useApi<EmployeePerformance>(`/hr/employees/${id}/performance`);
  const team = useApi<EmployeeList>(emp && emp.directReports > 0 ? `/hr/employees?managerId=${id}` : null);
  const manage = can("hr.employees.manage");

  if (error) return <ErrorText>{error}</ErrorText>;
  if (!emp) return null;
  const tasks = timeline.data?.tasks;

  return (
    <>
      <Link
        href="/app/rh/colaboradores"
        className="mb-3 inline-flex items-center gap-1 text-sm text-ink-soft hover:text-ink"
      >
        <ArrowLeft size={14} /> Colaboradores
      </Link>
      <PageHeader
        title={emp.fullName}
        subtitle={[emp.positionTitle, emp.departmentName].filter(Boolean).join(" · ") || undefined}
        actions={
          <div className="flex items-center gap-2">
            {emp.relation === "self" && (
              <span className="rounded-full bg-track px-2.5 py-1 text-xs font-medium">Sua ficha</span>
            )}
            <StatusPill status={emp.status} />
            {manage && !editing && (
              <Button variant="ghost" onClick={() => setEditing(true)}>
                <Pencil size={15} /> Editar
              </Button>
            )}
          </div>
        }
      />

      {editing && (
        <Card className="mb-6">
          <EmployeeForm
            employee={emp}
            onSaved={async () => {
              setEditing(false);
              await Promise.all([reload(), timeline.reload()]);
            }}
            onCancel={() => setEditing(false)}
          />
        </Card>
      )}

      <div className="grid gap-5 lg:grid-cols-3">
        <Panel title="Ficha" className="lg:col-span-2">
          <dl className="grid gap-4 sm:grid-cols-3">
            <Field label="E-mail">{emp.email}</Field>
            <Field label="Telefone">{emp.phone}</Field>
            <Field label="Usuário vinculado">
              {emp.userId ? (
                (emp.userName ?? "Vinculado")
              ) : (
                <span className="text-ink-soft">Sem vínculo</span>
              )}
            </Field>
            <Field label="Departamento">{emp.departmentName}</Field>
            <Field label="Cargo">{emp.positionTitle}</Field>
            <Field label="Gestor">
              {emp.managerId ? (
                <Link href={`/app/rh/colaboradores/${emp.managerId}`} className="hover:text-brand">
                  {emp.managerName}
                </Link>
              ) : null}
            </Field>
            <Field label="Admissão">{fmtDay(emp.hiredAt)}</Field>
            <Field label="Tempo de casa">{tenure(emp.hiredAt, emp.terminatedAt)}</Field>
            <Field label="Contratação">
              {emp.employmentType ? EMPLOYMENT_TYPE_LABELS[emp.employmentType] : null}
            </Field>
            <Field label="Modelo de trabalho">{emp.workMode ? WORK_MODE_LABELS[emp.workMode] : null}</Field>
            {emp.terminatedAt && <Field label="Desligamento">{fmtDay(emp.terminatedAt)}</Field>}
            <Field label="Equipe direta">
              {emp.directReports ? `${emp.directReports} pessoa(s)` : "Nenhuma"}
            </Field>
          </dl>
        </Panel>

        <BehavioralPanel dev={dev.data ?? null} self={emp.relation === "self"} />
      </div>

      <DevelopmentSection
        emp={emp}
        dev={dev.data ?? null}
        reload={async () => {
          await Promise.all([dev.reload(), timeline.reload()]);
        }}
      />

      <PerformanceSection perf={perf.data ?? null} self={emp.relation === "self"} />

      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <Panel
          title="Tarefas no SCI"
          subtitle="As mesmas tarefas do módulo Tarefas, atribuídas ao usuário vinculado (não são copiadas)"
        >
          {!emp.userId && (
            <Empty title="Sem usuário vinculado">Vincule a ficha ao usuário para ver as tarefas.</Empty>
          )}
          {emp.userId && tasks === null && (
            <Empty title="Sem permissão para ver tarefas">Seu papel não inclui a leitura de tarefas.</Empty>
          )}
          {tasks && (
            <>
              <div className="mb-4 grid grid-cols-3 gap-2">
                <Kpi label="Em aberto" value={tasks.open} tip="Tarefas pendentes ou em andamento." />
                <Kpi
                  label="Atrasadas"
                  value={tasks.overdue}
                  tone={tasks.overdue ? "bad" : "ok"}
                  tip="Em aberto com prazo vencido."
                />
                <Kpi
                  label="Concluídas (30d)"
                  value={tasks.doneLast30d}
                  tone="ok"
                  tip="Concluídas nos últimos 30 dias."
                />
              </div>
              <p className="mb-3 text-xs text-ink-soft">
                Volume de tarefas não mede produtividade sozinho: depende da complexidade, da carteira e do
                contexto.
              </p>
              {tasks.items.length === 0 ? (
                <Empty title="Nenhuma tarefa atribuída" />
              ) : (
                <ul className="divide-y divide-line text-sm">
                  {tasks.items.map((t) => (
                    <li key={t.id} className="flex items-start justify-between gap-3 py-2">
                      <div className="min-w-0">
                        <div
                          className={`truncate ${t.status === "done" || t.status === "cancelled" ? "text-ink-soft line-through" : ""}`}
                        >
                          {t.title}
                        </div>
                        <div className="text-xs text-ink-soft">
                          {[t.customerName, `Prioridade ${PRIORITY[t.priority].toLowerCase()}`]
                            .filter(Boolean)
                            .join(" · ")}
                        </div>
                      </div>
                      <div className="shrink-0 text-right text-xs text-ink-soft">
                        <div>{TASK_STATUS[t.status]}</div>
                        <div>{t.dueDate ? `prazo ${fmtDay(t.dueDate)}` : "sem prazo"}</div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              <Link href="/app/planos" className="mt-3 inline-block text-sm font-medium hover:underline">
                Abrir Tarefas
              </Link>
            </>
          )}
        </Panel>

        <Panel title="Histórico de movimentações">
          {timeline.error && <ErrorText>{timeline.error}</ErrorText>}
          {timeline.data && timeline.data.events.length === 0 && (
            <Empty title="Sem movimentações registradas" />
          )}
          {timeline.data && timeline.data.events.length > 0 && (
            <ol className="relative space-y-4 border-l border-line pl-4">
              {timeline.data.events.map((e) => (
                <li key={e.id} className="relative">
                  <span
                    className="logo-gradient-v absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full"
                    aria-hidden
                  />
                  <div className="text-sm font-medium">{EMPLOYEE_EVENT_LABELS[e.type]}</div>
                  {eventText(e) && <div className="text-sm text-ink-soft">{eventText(e)}</div>}
                  <div className="text-xs text-ink-soft">
                    {fmtDay(e.effectiveDate)}
                    {e.createdByName ? ` · por ${e.createdByName}` : ""}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </Panel>
      </div>

      {team.data && team.data.items.length > 0 && (
        <Panel title="Equipe direta" className="mt-5">
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {team.data.items.map((p) => (
              <li key={p.id}>
                <Link
                  href={`/app/rh/colaboradores/${p.id}`}
                  className="block rounded-xl border border-line/70 bg-white/70 p-3 hover:border-ink/30"
                >
                  <div className="text-sm font-medium">{p.fullName}</div>
                  <div className="text-xs text-ink-soft">{p.positionTitle ?? "Sem cargo"}</div>
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </>
  );
}
