"use client";

import {
  EMPLOYEE_STATUS_LABELS,
  EMPLOYEE_STATUSES,
  type Department,
  type EmployeeList,
} from "@sci/contracts";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Link2Off, Plus, Search } from "lucide-react";
import { useState } from "react";
import { EmployeeForm } from "@/components/hr-employee-form";
import { StatusPill, tenure } from "@/components/hr";
import { Button, Card, Empty, ErrorText, PageHeader } from "@/components/ui";
import { useSession } from "@/lib/session";
import { useApi } from "@/lib/use-api";

export default function ColaboradoresPage() {
  const { can } = useSession();
  const router = useRouter();
  const [q, setQ] = useState("");
  const [dept, setDept] = useState("");
  const [status, setStatus] = useState("");
  const [creating, setCreating] = useState(false);
  const params = new URLSearchParams({ limit: "500" });
  if (q) params.set("q", q);
  if (dept) params.set("departmentId", dept);
  if (status) params.set("status", status);
  const { data, error } = useApi<EmployeeList>(`/hr/employees?${params}`);
  const depts = useApi<Department[]>("/hr/departments").data ?? [];
  const manage = can("hr.employees.manage");
  const all = can("hr.employees.read");

  return (
    <>
      <PageHeader
        title="Colaboradores"
        subtitle={
          data
            ? `${data.total} colaborador(es)${all ? "" : " no seu escopo (você e a sua equipe)"}`
            : undefined
        }
        actions={
          manage && (
            <Button onClick={() => setCreating((v) => !v)}>
              <Plus size={16} /> Novo colaborador
            </Button>
          )
        }
      />
      {creating && (
        <Card className="mb-6">
          <p className="mb-4 text-sm text-ink-soft">
            Vincule ao usuário que já existe no sistema para trazer as tarefas e atividades dele. Quem ainda
            não tem usuário pode ser cadastrado sem vínculo.
          </p>
          <EmployeeForm
            onSaved={(e) => router.push(`/app/rh/colaboradores/${e.id}`)}
            onCancel={() => setCreating(false)}
          />
        </Card>
      )}
      <div className="mb-4 flex flex-wrap gap-2">
        <div className="relative w-full max-w-xs">
          <Search size={16} className="absolute left-3 top-2.5 text-ink-soft" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar por nome ou e-mail"
            aria-label="Buscar colaborador"
            className="w-full rounded-control border border-line bg-white py-2 pl-9 pr-3 text-sm outline-none focus:border-brand"
          />
        </div>
        <select
          aria-label="Departamento"
          value={dept}
          onChange={(e) => setDept(e.target.value)}
          className="rounded-control border border-line bg-white px-2.5 py-2 text-sm"
        >
          <option value="">Todos os departamentos</option>
          {depts.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Situação"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="rounded-control border border-line bg-white px-2.5 py-2 text-sm"
        >
          <option value="">Todas as situações</option>
          {EMPLOYEE_STATUSES.map((s) => (
            <option key={s} value={s}>
              {EMPLOYEE_STATUS_LABELS[s]}
            </option>
          ))}
        </select>
      </div>
      {error && <ErrorText>{error}</ErrorText>}
      {data && data.items.length === 0 && (
        <Empty
          title={q || dept || status ? "Nenhum colaborador com esses filtros" : "Nenhum colaborador ainda"}
        >
          {manage
            ? "Cadastre os colaboradores e vincule cada um ao usuário que já existe no sistema."
            : "Você vê a sua ficha e a da sua equipe quando o RH as cadastrar."}
        </Empty>
      )}
      {data && data.items.length > 0 && (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead className="border-b border-line text-left text-xs uppercase tracking-wide text-ink-soft">
              <tr>
                <th className="px-5 py-3 font-medium">Colaborador</th>
                <th className="px-5 py-3 font-medium">Departamento</th>
                <th className="px-5 py-3 font-medium">Cargo</th>
                <th className="px-5 py-3 font-medium">Gestor</th>
                <th className="px-5 py-3 font-medium">Tempo de casa</th>
                <th className="px-5 py-3 font-medium">Situação</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((e) => (
                <tr key={e.id} className="border-b border-line last:border-0 hover:bg-canvas/60">
                  <td className="px-5 py-3">
                    <Link href={`/app/rh/colaboradores/${e.id}`} className="font-medium hover:text-brand">
                      {e.fullName}
                    </Link>
                    <div className="mt-0.5 flex items-center gap-1 text-xs text-ink-soft">
                      {e.relation === "self" && <span className="font-semibold text-ink">Você · </span>}
                      {e.userId ? (
                        (e.email ?? "Usuário vinculado")
                      ) : (
                        <>
                          <Link2Off size={12} aria-hidden /> sem usuário vinculado
                        </>
                      )}
                    </div>
                  </td>
                  <td className="px-5 py-3 text-ink-soft">{e.departmentName ?? "—"}</td>
                  <td className="px-5 py-3 text-ink-soft">{e.positionTitle ?? "—"}</td>
                  <td className="px-5 py-3 text-ink-soft">{e.managerName ?? "—"}</td>
                  <td className="px-5 py-3 text-ink-soft">{tenure(e.hiredAt, e.terminatedAt)}</td>
                  <td className="px-5 py-3">
                    <StatusPill status={e.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}
