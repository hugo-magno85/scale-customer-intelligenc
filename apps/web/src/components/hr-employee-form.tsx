"use client";

import {
  EMPLOYEE_STATUS_LABELS,
  EMPLOYEE_STATUSES,
  EMPLOYMENT_TYPE_LABELS,
  EMPLOYMENT_TYPES,
  WORK_MODE_LABELS,
  WORK_MODES,
  type Department,
  type Employee,
  type EmployeeList,
  type LinkableUser,
  type Position,
} from "@sci/contracts";
import { useState, type FormEvent } from "react";
import { orNull, Select } from "@/components/hr";
import { Button, ErrorText, Input } from "@/components/ui";
import { api } from "@/lib/api";
import { useApi } from "@/lib/use-api";

/**
 * Cadastro e edição da ficha. O vínculo é com um usuário que já existe na empresa (não cria usuário).
 * Desligamento pede confirmação explícita antes de gravar.
 */
export function EmployeeForm({
  employee,
  onSaved,
  onCancel,
}: {
  employee?: Employee;
  onSaved: (e: Employee) => void;
  onCancel: () => void;
}) {
  const deptsQ = useApi<Department[]>("/hr/departments");
  const positionsQ = useApi<Position[]>("/hr/positions");
  const peopleQ = useApi<EmployeeList>("/hr/employees?status=active&limit=500");
  const linkableQ = useApi<LinkableUser[]>("/hr/linkable-users");
  const depts = deptsQ.data ?? [];
  const positions = positionsQ.data ?? [];
  const people = peopleQ.data?.items ?? [];
  const linkable = linkableQ.data ?? [];
  const [status, setStatus] = useState(employee?.status ?? "active");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const users = employee?.userId
    ? [{ userId: employee.userId, name: employee.userName ?? "Usuário atual", email: "" }, ...linkable]
    : linkable;
  const managers = people.filter((p) => p.id !== employee?.id);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = {
      fullName: String(f.get("fullName") ?? "").trim(),
      userId: orNull(f.get("userId")),
      email: orNull(f.get("email")),
      phone: orNull(f.get("phone")),
      departmentId: orNull(f.get("departmentId")),
      positionId: orNull(f.get("positionId")),
      managerId: orNull(f.get("managerId")),
      hiredAt: orNull(f.get("hiredAt")),
      employmentType: orNull(f.get("employmentType")),
      workMode: orNull(f.get("workMode")),
      status,
      terminatedAt: status === "terminated" ? orNull(f.get("terminatedAt")) : null,
    };
    if (status === "terminated" && employee?.status !== "terminated") {
      const ok = window.confirm(
        `Confirmar o desligamento de ${body.fullName}? A ficha continua no histórico, mas sai do quadro ativo.`,
      );
      if (!ok) return;
    }
    setSaving(true);
    try {
      const saved = employee
        ? await api<Employee>(`/hr/employees/${employee.id}`, { method: "PATCH", json: body })
        : await api<Employee>("/hr/employees", { json: body });
      setError(null);
      onSaved(saved);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  // Só abre com as listas carregadas: um <select> renderizado sem as opções perde o valor atual
  // (defaultValue não é reaplicado) e salvaria departamento, cargo ou gestor vazios.
  const loadError = deptsQ.error ?? positionsQ.error ?? peopleQ.error ?? linkableQ.error;
  if (loadError) return <ErrorText>{loadError}</ErrorText>;
  if (!deptsQ.data || !positionsQ.data || !peopleQ.data || !linkableQ.data) {
    return <p className="text-sm text-ink-soft">Carregando o formulário…</p>;
  }

  return (
    <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <Input
        label="Nome completo"
        name="fullName"
        required
        maxLength={160}
        defaultValue={employee?.fullName}
      />
      <Select label="Usuário do sistema (vínculo)" name="userId" defaultValue={employee?.userId ?? ""}>
        <option value="">Sem vínculo</option>
        {users.map((u) => (
          <option key={u.userId} value={u.userId}>
            {u.name}
            {u.email ? ` · ${u.email}` : ""}
          </option>
        ))}
      </Select>
      <Input label="E-mail" name="email" type="email" defaultValue={employee?.email ?? ""} />
      <Input label="Telefone" name="phone" maxLength={40} defaultValue={employee?.phone ?? ""} />
      <Select label="Departamento" name="departmentId" defaultValue={employee?.departmentId ?? ""}>
        <option value="">Não definido</option>
        {depts.map((d) => (
          <option key={d.id} value={d.id}>
            {d.name}
          </option>
        ))}
      </Select>
      <Select label="Cargo" name="positionId" defaultValue={employee?.positionId ?? ""}>
        <option value="">Não definido</option>
        {positions.map((p) => (
          <option key={p.id} value={p.id}>
            {p.title}
            {p.level ? ` · ${p.level}` : ""}
          </option>
        ))}
      </Select>
      <Select label="Gestor" name="managerId" defaultValue={employee?.managerId ?? ""}>
        <option value="">Sem gestor</option>
        {managers.map((p) => (
          <option key={p.id} value={p.id}>
            {p.fullName}
          </option>
        ))}
      </Select>
      <Input label="Data de admissão" name="hiredAt" type="date" defaultValue={employee?.hiredAt ?? ""} />
      <Select label="Tipo de contratação" name="employmentType" defaultValue={employee?.employmentType ?? ""}>
        <option value="">Não informado</option>
        {EMPLOYMENT_TYPES.map((t) => (
          <option key={t} value={t}>
            {EMPLOYMENT_TYPE_LABELS[t]}
          </option>
        ))}
      </Select>
      <Select label="Modelo de trabalho" name="workMode" defaultValue={employee?.workMode ?? ""}>
        <option value="">Não informado</option>
        {WORK_MODES.map((t) => (
          <option key={t} value={t}>
            {WORK_MODE_LABELS[t]}
          </option>
        ))}
      </Select>
      <Select
        label="Situação"
        name="status"
        value={status}
        onChange={(e) => setStatus(e.target.value as typeof status)}
      >
        {EMPLOYEE_STATUSES.map((s) => (
          <option key={s} value={s}>
            {EMPLOYEE_STATUS_LABELS[s]}
          </option>
        ))}
      </Select>
      {status === "terminated" && (
        <Input
          label="Data de desligamento"
          name="terminatedAt"
          type="date"
          required
          defaultValue={employee?.terminatedAt ?? ""}
        />
      )}
      {error && (
        <div className="sm:col-span-2 lg:col-span-3">
          <ErrorText>{error}</ErrorText>
        </div>
      )}
      <div className="flex gap-2 sm:col-span-2 lg:col-span-3">
        <Button type="submit" disabled={saving}>
          {saving ? "Salvando…" : employee ? "Salvar alterações" : "Cadastrar colaborador"}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancelar
        </Button>
      </div>
    </form>
  );
}
