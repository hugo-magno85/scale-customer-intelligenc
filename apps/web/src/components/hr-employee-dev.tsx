"use client";

import {
  COMPETENCY_TYPE_LABELS,
  ENROLLMENT_STATUS_LABELS,
  type Competency,
  type DevelopmentPlan,
  type Employee,
  type EmployeeDevelopment,
} from "@sci/contracts";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Panel } from "@/components/bi";
import { fmtDay } from "@/components/hr";
import { DiscBars, FeedbackItem, PlanCard, Predominant } from "@/components/hr-dev";
import { Button, Empty, ErrorText, Input } from "@/components/ui";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import { useApi } from "@/lib/use-api";

const BEHAVIORAL_EMPTY = {
  not_answered: "Ainda não respondeu o questionário.",
  not_shared: "A pessoa respondeu e optou por não compartilhar o resultado.",
};

/** Quadro "Perfil comportamental" da ficha (só aparece o que a pessoa compartilhou ou o RH autorizado vê). */
export function BehavioralPanel({ dev, self }: { dev: EmployeeDevelopment | null; self: boolean }) {
  return (
    <Panel
      title="Perfil comportamental"
      subtitle="Apoio a conversas de desenvolvimento; não é critério de contratação, promoção ou desligamento"
    >
      {!dev && <p className="text-sm text-ink-soft">Carregando…</p>}
      {dev && !dev.behavioral && (
        <p className="text-sm text-ink-soft">
          {BEHAVIORAL_EMPTY[dev.behavioralState as keyof typeof BEHAVIORAL_EMPTY]}{" "}
          {self && (
            <Link href="/app/rh/perfil-comportamental" className="font-medium text-brand hover:underline">
              Responder agora
            </Link>
          )}
        </p>
      )}
      {dev?.behavioral && (
        <>
          <div className="mb-3 flex items-center gap-2 text-xs text-ink-soft">
            <Predominant value={dev.behavioral.predominant} />
            {dev.behavioral.source === "imported" ? "Importado" : "Questionário"} em{" "}
            {fmtDay(dev.behavioral.assessedAt)}
          </div>
          <DiscBars p={dev.behavioral} />
        </>
      )}
    </Panel>
  );
}

/** Blocos de desenvolvimento da ficha: competências do cargo, PDI, feedbacks e treinamentos. */
export function DevelopmentSection({
  emp,
  dev,
  reload,
}: {
  emp: Employee;
  dev: EmployeeDevelopment | null;
  reload: () => Promise<void>;
}) {
  const { can } = useSession();
  const competencies = useApi<Competency[]>("/hr/competencies").data ?? [];
  const canDevelop = emp.relation === "team" || (emp.relation === "hr" && can("hr.employees.manage"));
  const [error, setError] = useState<string | null>(null);

  async function createPlan(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      await api<DevelopmentPlan>("/hr/development-plans", {
        json: { employeeId: emp.id, title: f.get("title") },
      });
      setError(null);
      await reload();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  if (!dev) return null;
  const active = dev.plans.filter((p) => p.status === "active");
  return (
    <div className="mt-5 grid gap-5 lg:grid-cols-2">
      <Panel
        title="PDI"
        subtitle="Ações combinadas; cada uma pode ter a sua tarefa no módulo Tarefas"
        actions={
          <Link href="/app/rh/pdi" className="text-xs font-medium text-brand hover:underline">
            Ver todos
          </Link>
        }
      >
        {error && (
          <div className="mb-3">
            <ErrorText>{error}</ErrorText>
          </div>
        )}
        {dev.plans.length === 0 && !canDevelop && <Empty title="Sem PDI registrado" />}
        {canDevelop && active.length === 0 && (
          <form
            onSubmit={createPlan}
            className="mb-4 flex flex-wrap items-end gap-2 rounded-xl bg-canvas p-3"
          >
            <div className="min-w-[200px] flex-1">
              <Input label="Novo PDI" name="title" required maxLength={160} defaultValue="PDI 2027" />
            </div>
            <Button type="submit">Criar PDI</Button>
          </form>
        )}
        <div className="space-y-3">
          {dev.plans.map((p) => (
            <PlanCard
              key={p.id}
              plan={p}
              competencies={competencies}
              onChange={() => void reload()}
              showEmployee={false}
            />
          ))}
        </div>
      </Panel>

      <div className="grid gap-5">
        <Panel
          title="Competências esperadas no cargo"
          subtitle="Nível de 1 a 5 definido em Cargos e Competências"
        >
          {dev.expectedCompetencies.length === 0 ? (
            <p className="text-sm text-ink-soft">O cargo não tem competências definidas.</p>
          ) : (
            <ul className="grid gap-2 sm:grid-cols-2">
              {dev.expectedCompetencies.map((c) => (
                <li
                  key={c.competencyId}
                  className="flex items-center justify-between gap-2 rounded-lg bg-canvas px-3 py-2 text-sm"
                >
                  <span>
                    {c.name}
                    <span className="ml-1 text-[11px] text-ink-soft">{COMPETENCY_TYPE_LABELS[c.type]}</span>
                  </span>
                  <span className="flex gap-0.5" aria-label={`Nível esperado ${c.expectedLevel} de 5`}>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <span
                        key={n}
                        className={`h-2 w-3 rounded-sm ${n <= c.expectedLevel ? "bg-[#2B47FF]" : "bg-track"}`}
                      />
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-xs text-ink-soft">
            A avaliação de desempenho registra a competência de destaque e a que mais precisa de
            desenvolvimento.
          </p>
        </Panel>

        <Panel title="Treinamentos" subtitle="Inscrições no catálogo da empresa">
          {dev.enrollments.length === 0 ? (
            <p className="text-sm text-ink-soft">Nenhuma inscrição.</p>
          ) : (
            <ul className="divide-y divide-line">
              {dev.enrollments.map((en) => (
                <li key={en.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <span>{en.trainingTitle}</span>
                  <span className="text-xs text-ink-soft">
                    {ENROLLMENT_STATUS_LABELS[en.status]}
                    {en.completedAt ? ` em ${fmtDay(en.completedAt)}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel
        className="lg:col-span-2"
        title="Feedbacks"
        subtitle="Compartilhados com a pessoa (rascunhos aparecem só para quem escreveu)"
        actions={
          <Link href="/app/rh/feedbacks" className="text-xs font-medium text-brand hover:underline">
            {canDevelop ? "Registrar feedback" : "Ver todos"}
          </Link>
        }
      >
        {dev.feedbacks.length === 0 ? (
          <p className="text-sm text-ink-soft">Nenhum feedback registrado.</p>
        ) : (
          <ul className="divide-y divide-line">
            {dev.feedbacks.map((f) => (
              <FeedbackItem key={f.id} fb={f} onChange={() => void reload()} showEmployee={false} />
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
