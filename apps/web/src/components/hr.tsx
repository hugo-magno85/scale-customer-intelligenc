"use client";

import { EMPLOYEE_STATUS_LABELS, type EmployeeStatus } from "@sci/contracts";
import type { ReactNode, SelectHTMLAttributes } from "react";
import { Tip } from "@/components/bi";

/** Paleta clara e vibrante do SCI para os indicadores do RH. */
export const HR_TONE = {
  ok: { color: "#00BF63", ink: "#00502A", bg: "#E6F9EF", ring: "#B8EDD0" },
  bad: { color: "#E5485D", ink: "#7A0F20", bg: "#FDECEE", ring: "#F7C4CB" },
  warn: { color: "#F59E0B", ink: "#6B4100", bg: "#FFF4DE", ring: "#FBDDA0" },
  blue: { color: "#2B47FF", ink: "#111633", bg: "#EEF1FF", ring: "#D3DAFF" },
  gray: { color: "#64748B", ink: "#1E293B", bg: "#F1F4F9", ring: "#DDE3EC" },
};
export type HrTone = keyof typeof HR_TONE;

export function Kpi({
  label,
  value,
  hint,
  tip,
  tone = "blue",
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tip: string;
  tone?: HrTone;
}) {
  const t = HR_TONE[tone];
  return (
    <div
      className="flex flex-col gap-2 rounded-[20px] p-4"
      style={{
        background: t.bg,
        boxShadow: `inset 0 0 0 1px ${t.ring}, 0 8px 24px -14px rgba(16,24,64,.16)`,
      }}
    >
      <div className="flex items-center gap-2">
        <span className="text-xs font-bold" style={{ color: t.ink }}>
          {label}
        </span>
        <span className="ml-auto">
          <Tip text={tip} />
        </span>
      </div>
      <div
        className="font-[Inter_Tight,Inter,sans-serif] text-[30px] font-bold leading-none tracking-[-0.03em]"
        style={{ color: t.ink }}
      >
        {value}
      </div>
      {hint && <div className="text-[11px] font-medium text-[#4A5068]">{hint}</div>}
    </div>
  );
}

const STATUS_TONE: Record<EmployeeStatus, string> = {
  active: "bg-[#E6F9EF] text-[#00502A]",
  on_leave: "bg-[#FFF4DE] text-[#6B4100]",
  terminated: "bg-[#F1F4F9] text-[#475569]",
};

export function StatusPill({ status }: { status: EmployeeStatus }) {
  return (
    <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${STATUS_TONE[status]}`}>
      {EMPLOYEE_STATUS_LABELS[status]}
    </span>
  );
}

export function Select({
  label,
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { label: string; children: ReactNode }) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-medium text-ink">{label}</span>
      <select
        className="w-full rounded-control border border-ink-soft/50 bg-white px-3 py-2 text-sm outline-none transition focus:border-ink focus:ring-2 focus:ring-brand/30"
        {...props}
      >
        {children}
      </select>
    </label>
  );
}

/** "2 anos e 3 meses" a partir da data de admissão (até hoje ou até o desligamento). */
export function tenure(from: string | null, until?: string | null) {
  if (!from) return "—";
  const a = new Date(`${from}T00:00:00`);
  const b = until ? new Date(`${until}T00:00:00`) : new Date();
  let months = (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth());
  if (b.getDate() < a.getDate()) months -= 1;
  if (months < 1) return "menos de 1 mês";
  const y = Math.floor(months / 12);
  const m = months % 12;
  const parts = [y ? `${y} ${y === 1 ? "ano" : "anos"}` : "", m ? `${m} ${m === 1 ? "mês" : "meses"}` : ""];
  return parts.filter(Boolean).join(" e ");
}

export const fmtDay = (d: string | null) => (d ? d.slice(0, 10).split("-").reverse().join("/") : "—");

/** Valor vazio de formulário vira null (limpa o campo); preenchido vai como texto. */
export const orNull = (v: FormDataEntryValue | null) => {
  const s = typeof v === "string" ? v.trim() : "";
  return s ? s : null;
};
