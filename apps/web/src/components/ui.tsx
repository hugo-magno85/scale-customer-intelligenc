import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from "react";

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`rounded-card border border-line bg-white p-5 shadow-card ${className}`}>{children}</div>
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-ink pb-4">
      <div>
        <h1 className="font-display text-[28px] font-medium leading-tight tracking-[-0.025em]">{title}</h1>
        {subtitle && <p className="mt-1.5 max-w-3xl text-sm text-ink-soft">{subtitle}</p>}
      </div>
      {actions}
    </div>
  );
}

export function Button({
  variant = "primary",
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "ghost" }) {
  const styles =
    variant === "primary"
      ? "bg-action text-white hover:bg-action/85 disabled:opacity-50"
      : "bg-transparent border border-ink text-ink hover:bg-ink hover:text-white disabled:opacity-50";
  return (
    <button
      className={`inline-flex items-center gap-2 rounded-control px-3.5 py-2 text-[15px] font-medium transition ${styles} ${className}`}
      {...props}
    />
  );
}

export function Input({ label, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-medium text-ink">{label}</span>
      <input
        className="w-full rounded-control border border-ink-soft/50 bg-white px-3 py-2 text-sm outline-none transition focus:border-ink focus:ring-2 focus:ring-brand/30"
        {...props}
      />
    </label>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-card border border-dashed border-line bg-white px-6 py-12 text-center">
      <p className="font-medium">{title}</p>
      {children && <div className="mx-auto mt-2 max-w-md text-sm text-ink-soft">{children}</div>}
    </div>
  );
}

export function ErrorText({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-control border-l-2 border-risk bg-risk/10 px-3 py-2 text-sm text-ink">{children}</p>
  );
}
