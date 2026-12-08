"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { HR_DELIVERED_STAGE, HR_NAV } from "@/lib/hr-navigation";

/** Submenu do módulo RH | Gestão de Pessoas (os 15 itens; os de etapas futuras ficam marcados). */
export default function HrLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const active = (href: string) => (href === "/app/rh" ? pathname === href : pathname.startsWith(href));
  return (
    <div>
      <div className="mb-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-ink-soft">
        RH | Gestão de Pessoas
      </div>
      <nav aria-label="Menu do RH" className="-mx-1 mb-6 overflow-x-auto pb-1">
        <ul className="flex min-w-max gap-1 px-1">
          {HR_NAV.map((n) => {
            const on = active(n.href);
            const soon = n.stage > HR_DELIVERED_STAGE;
            return (
              <li key={n.href}>
                <Link
                  href={n.href}
                  title={n.description}
                  aria-current={on ? "page" : undefined}
                  className={`flex items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-[13px] transition ${
                    on
                      ? "bg-ink font-medium text-white"
                      : soon
                        ? "text-ink-soft/80 hover:bg-white hover:text-ink"
                        : "bg-white text-ink shadow-[inset_0_0_0_1px_rgba(16,24,64,.10)] hover:bg-canvas"
                  }`}
                >
                  <n.icon size={14} aria-hidden />
                  {n.label}
                  {soon && (
                    <span
                      className={`rounded-full px-1.5 text-[10px] font-semibold ${
                        on ? "bg-white/20 text-white" : "bg-track text-ink-soft"
                      }`}
                    >
                      Etapa {n.stage}
                    </span>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      {children}
    </div>
  );
}
