"use client";

import {
  ENROLLMENT_STATUS_LABELS,
  ENROLLMENT_STATUSES,
  type Competency,
  type EmployeeList,
  type Enrollment,
  type Training,
} from "@sci/contracts";
import { Clock, GraduationCap, Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Panel } from "@/components/bi";
import { fmtDay, orNull, Select } from "@/components/hr";
import { developable } from "@/components/hr-dev";
import { Button, Card, Empty, ErrorText, Input, PageHeader } from "@/components/ui";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import { useApi } from "@/lib/use-api";

function Enrollments({ training, onChange }: { training: Training; onChange: () => void }) {
  const { can } = useSession();
  const list = useApi<Enrollment[]>(`/hr/trainings/${training.id}/enrollments`);
  const people = useApi<EmployeeList>("/hr/employees?limit=500");
  const enrolled = new Set(
    (list.data ?? []).filter((e) => e.status !== "cancelled").map((e) => e.employeeId),
  );
  const candidates = developable(people.data, can("hr.employees.manage")).filter((e) => !enrolled.has(e.id));
  const [picked, setPicked] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  async function enroll() {
    if (!picked.length) return;
    if (!window.confirm(`Inscrever ${picked.length} pessoa(s) em "${training.title}"?`)) return;
    try {
      await api(`/hr/trainings/${training.id}/enrollments`, { json: { employeeIds: picked } });
      setPicked([]);
      setError(null);
      await list.reload();
      onChange();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function setStatus(en: Enrollment, status: Enrollment["status"]) {
    if (
      !window.confirm(`Marcar a inscrição de ${en.employeeName} como "${ENROLLMENT_STATUS_LABELS[status]}"?`)
    )
      return;
    try {
      await api(`/hr/enrollments/${en.id}`, { method: "PATCH", json: { status } });
      await list.reload();
      onChange();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div className="mt-4 border-t border-line pt-4">
      {error && (
        <div className="mb-3">
          <ErrorText>{error}</ErrorText>
        </div>
      )}
      {candidates.length > 0 && (
        <div className="mb-4 flex flex-wrap items-end gap-2">
          <label className="block min-w-[240px] flex-1 text-sm">
            <span className="mb-1 block font-medium">Inscrever pessoas da sua equipe</span>
            <select
              multiple
              value={picked}
              onChange={(e) => setPicked([...e.target.selectedOptions].map((o) => o.value))}
              className="h-28 w-full rounded-control border border-ink-soft/50 bg-white px-2 py-1 text-sm"
            >
              {candidates.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.fullName}
                  {e.departmentName ? ` · ${e.departmentName}` : ""}
                </option>
              ))}
            </select>
          </label>
          <Button onClick={() => void enroll()} disabled={!picked.length}>
            Inscrever {picked.length || ""}
          </Button>
        </div>
      )}
      {list.data?.length === 0 && <p className="text-sm text-ink-soft">Nenhuma inscrição no seu escopo.</p>}
      <ul className="divide-y divide-line">
        {list.data?.map((en) => (
          <li key={en.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
            <span>
              {en.employeeName}
              {en.completedAt && (
                <span className="ml-2 text-xs text-ink-soft">concluído em {fmtDay(en.completedAt)}</span>
              )}
            </span>
            <select
              aria-label={`Situação de ${en.employeeName}`}
              value={en.status}
              onChange={(e) => void setStatus(en, e.target.value as Enrollment["status"])}
              className="rounded-control border border-line bg-white px-2 py-1 text-xs"
            >
              {ENROLLMENT_STATUSES.filter((s) => en.canManage || s !== "cancelled").map((s) => (
                <option key={s} value={s}>
                  {ENROLLMENT_STATUS_LABELS[s]}
                </option>
              ))}
            </select>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function TreinamentosPage() {
  const { can } = useSession();
  const manage = can("hr.employees.manage");
  const trainings = useApi<Training[]>("/hr/trainings");
  const competencies = useApi<Competency[]>("/hr/competencies").data ?? [];
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const hours = orNull(f.get("hours"));
    try {
      await api("/hr/trainings", {
        json: {
          title: f.get("title"),
          category: orNull(f.get("category")),
          competencyId: orNull(f.get("competencyId")),
          format: orNull(f.get("format")),
          hours: hours ? Number(hours.replace(",", ".")) : null,
          audience: orNull(f.get("audience")),
        },
      });
      setCreating(false);
      setError(null);
      await trainings.reload();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <>
      <PageHeader
        title="Treinamentos"
        subtitle="Catálogo da empresa, ligado às competências. Gestores inscrevem a equipe; cada pessoa atualiza o próprio andamento."
        actions={
          manage && (
            <Button onClick={() => setCreating((v) => !v)}>
              <Plus size={16} /> Novo treinamento
            </Button>
          )
        }
      />
      {creating && (
        <Card className="mb-6">
          <form onSubmit={create} className="grid gap-3 sm:grid-cols-3">
            <Input label="Título" name="title" required maxLength={160} />
            <Input label="Categoria" name="category" maxLength={60} />
            <Select label="Competência" name="competencyId" defaultValue="">
              <option value="">Não vinculada</option>
              {competencies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
            <Input label="Formato (ex.: Workshop, EAD)" name="format" maxLength={60} />
            <Input label="Carga horária (h)" name="hours" inputMode="decimal" />
            <Input label="Público" name="audience" maxLength={120} />
            <div className="flex gap-2 sm:col-span-3">
              <Button type="submit">Salvar treinamento</Button>
              <Button type="button" variant="ghost" onClick={() => setCreating(false)}>
                Cancelar
              </Button>
            </div>
          </form>
        </Card>
      )}
      {error && (
        <div className="mb-4">
          <ErrorText>{error}</ErrorText>
        </div>
      )}
      {trainings.error && <ErrorText>{trainings.error}</ErrorText>}
      {trainings.data?.length === 0 && (
        <Empty title="Nenhum treinamento no catálogo">
          {manage
            ? "Cadastre os treinamentos que a empresa oferece."
            : "O RH ainda não cadastrou treinamentos."}
        </Empty>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        {trainings.data?.map((t) => (
          <Panel
            key={t.id}
            title={
              <span className="flex items-center gap-2">
                <GraduationCap size={16} className="text-brand" aria-hidden /> {t.title}
              </span>
            }
            subtitle={[t.category, t.format, t.audience && `Público: ${t.audience}`]
              .filter(Boolean)
              .join(" · ")}
            actions={
              <Button variant="ghost" onClick={() => setOpen(open === t.id ? null : t.id)}>
                {open === t.id ? "Fechar" : "Inscrições"}
              </Button>
            }
          >
            <div className="flex flex-wrap gap-2 text-xs">
              {t.competencyName && (
                <span className="rounded-full bg-[#EEF1FF] px-2.5 py-1 font-semibold text-[#111633]">
                  {t.competencyName}
                </span>
              )}
              {t.hours !== null && (
                <span className="inline-flex items-center gap-1 rounded-full bg-canvas px-2.5 py-1">
                  <Clock size={12} aria-hidden /> {String(t.hours).replace(".", ",")} h
                </span>
              )}
              <span className="rounded-full bg-canvas px-2.5 py-1">{t.enrolled} inscrito(s)</span>
              <span className="rounded-full bg-[#E6F9EF] px-2.5 py-1 text-[#00502A]">
                {t.completed} concluído(s)
              </span>
            </div>
            {open === t.id && <Enrollments training={t} onChange={() => void trainings.reload()} />}
          </Panel>
        ))}
      </div>
    </>
  );
}
