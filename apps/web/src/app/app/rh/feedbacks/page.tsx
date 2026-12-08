"use client";

import {
  FEEDBACK_TYPE_LABELS,
  FEEDBACK_TYPES,
  type Competency,
  type EmployeeList,
  type Feedback,
} from "@sci/contracts";
import { Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Panel } from "@/components/bi";
import { orNull, Select } from "@/components/hr";
import { developable, FeedbackItem, Textarea } from "@/components/hr-dev";
import { Button, Card, Empty, ErrorText, PageHeader } from "@/components/ui";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import { useApi } from "@/lib/use-api";

export default function FeedbacksPage() {
  const { can } = useSession();
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fbs = useApi<Feedback[]>("/hr/feedbacks");
  const competencies = useApi<Competency[]>("/hr/competencies").data ?? [];
  const people = useApi<EmployeeList>("/hr/employees?limit=500");
  const candidates = developable(people.data, can("hr.employees.manage"));
  const drafts = (fbs.data ?? []).filter((f) => f.status === "draft");
  const shared = (fbs.data ?? []).filter((f) => f.status === "shared");

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      await api("/hr/feedbacks", {
        json: {
          employeeId: f.get("employeeId"),
          type: f.get("type"),
          competencyId: orNull(f.get("competencyId")),
          content: f.get("content"),
          agreedAction: orNull(f.get("agreedAction")),
        },
      });
      setCreating(false);
      setError(null);
      await fbs.reload();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <>
      <PageHeader
        title="Feedbacks"
        subtitle="Todo feedback nasce como rascunho e só chega à pessoa depois que você revisa e confirma o compartilhamento."
        actions={
          candidates.length > 0 && (
            <Button onClick={() => setCreating((v) => !v)}>
              <Plus size={16} /> Novo feedback
            </Button>
          )
        }
      />
      {creating && (
        <Card className="mb-6">
          <form onSubmit={create} className="grid gap-3 sm:grid-cols-3">
            <Select label="Para" name="employeeId" required defaultValue="">
              <option value="" disabled>
                Selecione
              </option>
              {candidates.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.fullName}
                </option>
              ))}
            </Select>
            <Select label="Tipo" name="type" defaultValue="recognition">
              {FEEDBACK_TYPES.map((t) => (
                <option key={t} value={t}>
                  {FEEDBACK_TYPE_LABELS[t]}
                </option>
              ))}
            </Select>
            <Select label="Competência" name="competencyId" defaultValue="">
              <option value="">Não vinculada</option>
              {competencies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
            <div className="sm:col-span-3">
              <Textarea
                label="Feedback (descreva o fato observado e o impacto)"
                name="content"
                required
                maxLength={3000}
              />
            </div>
            <div className="sm:col-span-3">
              <Textarea label="Ação combinada (opcional)" name="agreedAction" maxLength={1000} rows={2} />
            </div>
            <div className="flex gap-2 sm:col-span-3">
              <Button type="submit">Salvar rascunho</Button>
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
      {fbs.error && <ErrorText>{fbs.error}</ErrorText>}
      {drafts.length > 0 && (
        <Panel className="mb-5" title="Meus rascunhos" subtitle="Ninguém além de você vê os rascunhos">
          <ul className="divide-y divide-line">
            {drafts.map((f) => (
              <FeedbackItem key={f.id} fb={f} onChange={() => void fbs.reload()} />
            ))}
          </ul>
        </Panel>
      )}
      <Panel title="Compartilhados" subtitle={`${shared.length} feedback(s) no seu escopo`}>
        {fbs.data && shared.length === 0 && (
          <Empty title="Nenhum feedback compartilhado ainda">
            Os feedbacks que você recebe ou que a sua equipe recebe aparecem aqui.
          </Empty>
        )}
        <ul className="divide-y divide-line">
          {shared.map((f) => (
            <FeedbackItem key={f.id} fb={f} onChange={() => void fbs.reload()} />
          ))}
        </ul>
      </Panel>
    </>
  );
}
