"use client";

import { MODULE_INFO, MODULES, type Module } from "@sci/contracts";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Home, LogOut, Shield } from "lucide-react";
import { useEffect, useState } from "react";
import { MODULE_HOME, NAV, navItemFor, type NavItem } from "@/lib/navigation";
import { SessionProvider, useSession } from "@/lib/session";
import { ModuleLocked } from "@/components/modules";

const LAST_MODULE_KEY = "sci_module";

function NavLink({ n, active }: { n: NavItem; active: boolean }) {
  return (
    <Link
      href={n.href}
      className={`relative flex items-center gap-2.5 rounded-control px-2.5 py-2 text-sm transition ${
        active ? "bg-track font-medium text-ink" : "text-ink-soft hover:bg-canvas hover:text-ink"
      }`}
    >
      {active && (
        <span className="logo-gradient-v absolute inset-y-1.5 left-0 w-[3px] rounded-tag" aria-hidden />
      )}
      <n.icon size={16} />
      {n.label}
    </Link>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  const { user, membership, can, hasModule, switchTenant, logout } = useSession();
  const pathname = usePathname();
  const router = useRouter();
  const contracted = MODULES.filter((m) => hasModule(m));
  const page = navItemFor(pathname);
  const [lastModule, setLastModule] = useState<Module | null>(null);
  useEffect(() => {
    try {
      const v = localStorage.getItem(LAST_MODULE_KEY);
      if (v === "assistant" || v === "hub") setLastModule(v);
    } catch {
      /* navegador sem storage: segue com o padrão */
    }
  }, []);
  // Módulo em uso: o da página aberta; nas telas comuns, o último usado (se ainda contratado).
  const pageModule = page && page.module !== "shared" ? page.module : null;
  const current: Module | null =
    pageModule && contracted.includes(pageModule)
      ? pageModule
      : lastModule && contracted.includes(lastModule)
        ? lastModule
        : (contracted[0] ?? null);
  useEffect(() => {
    if (!pageModule || !contracted.includes(pageModule)) return;
    try {
      localStorage.setItem(LAST_MODULE_KEY, pageModule);
    } catch {
      /* ignora */
    }
  }, [pageModule, contracted]);
  const visible = NAV.filter((n) => can(n.permission));
  const moduleItems = visible.filter((n) => n.module === current);
  const sharedItems = visible.filter((n) => n.module === "shared");
  const locked = pageModule && !hasModule(pageModule) ? pageModule : null;
  const isActive = (n: NavItem) => pathname === n.href || pathname.startsWith(`${n.href}/`);

  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-line bg-white md:flex">
        <Link href="/app/inicio" className="block px-5 py-5">
          <div className="font-display text-[19px] font-medium leading-none tracking-[-0.02em]">
            Academia <span className="destaque !font-display !not-italic font-semibold">Scale</span>
          </div>
          <div className="mt-1.5 text-[11px] font-medium uppercase tracking-[0.18em] text-ink-soft">
            Customer Intelligence
          </div>
        </Link>
        {user.memberships.length > 0 && (
          <div className="px-4 pb-3">
            <select
              aria-label="Tenant"
              className="w-full rounded-control border border-line bg-canvas px-2.5 py-2 text-sm"
              value={membership?.tenantId ?? ""}
              onChange={(e) => switchTenant(e.target.value)}
            >
              {user.memberships.map((m) => (
                <option key={m.tenantId} value={m.tenantId}>
                  {m.tenantName}
                </option>
              ))}
            </select>
          </div>
        )}
        {contracted.length > 0 && (
          <div className="px-4 pb-3" role="tablist" aria-label="Módulo">
            <div className="flex gap-1 rounded-control bg-canvas p-1">
              {contracted.map((m) => (
                <button
                  key={m}
                  role="tab"
                  aria-selected={current === m}
                  onClick={() => router.push(MODULE_HOME[m])}
                  className={`flex-1 rounded-control px-2 py-1.5 text-xs font-medium transition ${
                    current === m ? "bg-white text-ink shadow-card" : "text-ink-soft hover:text-ink"
                  }`}
                >
                  {m === "assistant" ? "Assistant" : "Health Hub"}
                </button>
              ))}
            </div>
          </div>
        )}
        <nav className="flex-1 space-y-0.5 overflow-y-auto px-3">
          <Link
            href="/app/inicio"
            className={`relative flex items-center gap-2.5 rounded-control px-2.5 py-2 text-sm transition ${
              pathname === "/app/inicio"
                ? "bg-track font-medium text-ink"
                : "text-ink-soft hover:bg-canvas hover:text-ink"
            }`}
          >
            <Home size={16} /> Início
          </Link>
          {current && moduleItems.length > 0 && (
            <div className="px-2.5 pb-1 pt-4 text-[11px] font-medium uppercase tracking-[0.14em] text-ink-soft">
              {MODULE_INFO[current].label}
            </div>
          )}
          {moduleItems.map((n) => (
            <NavLink key={n.href} n={n} active={isActive(n)} />
          ))}
          {sharedItems.length > 0 && (
            <div className="px-2.5 pb-1 pt-4 text-[11px] font-medium uppercase tracking-[0.14em] text-ink-soft">
              Comum aos módulos
            </div>
          )}
          {sharedItems.map((n) => (
            <NavLink key={n.href} n={n} active={isActive(n)} />
          ))}
          {user.isPlatformAdmin && (
            <Link
              href="/platform"
              className="mt-3 flex items-center gap-2.5 rounded-control px-2.5 py-2 text-sm text-ink-soft hover:bg-canvas"
            >
              <Shield size={16} /> Superadmin
            </Link>
          )}
        </nav>
        <div className="border-t border-line p-4">
          <div className="truncate text-sm font-medium">{user.name}</div>
          <div className="truncate text-xs text-ink-soft">{membership?.roleName ?? "Sem tenant"}</div>
          <button
            onClick={() => void logout()}
            className="mt-2 flex items-center gap-1.5 text-xs text-ink-soft hover:text-ink"
          >
            <LogOut size={13} /> Sair
          </button>
        </div>
      </aside>
      <main
        className={`min-w-0 flex-1 px-4 py-6 md:px-10 md:py-8 ${
          pathname.startsWith("/app/dashboard") ? "theme-dashboard" : ""
        }`}
      >
        <div className="mb-5 flex gap-2 md:hidden">
          <select
            aria-label="Tela"
            className="min-w-0 flex-1 rounded-control border border-line bg-white px-2.5 py-2 text-sm"
            value={page?.href ?? (pathname === "/app/inicio" ? "/app/inicio" : "")}
            onChange={(e) => router.push(e.target.value)}
          >
            <option value="/app/inicio">Início</option>
            {contracted.map((m) => (
              <optgroup key={m} label={MODULE_INFO[m].label}>
                {visible
                  .filter((n) => n.module === m)
                  .map((n) => (
                    <option key={n.href} value={n.href}>
                      {n.label}
                    </option>
                  ))}
              </optgroup>
            ))}
            <optgroup label="Comum aos módulos">
              {sharedItems.map((n) => (
                <option key={n.href} value={n.href}>
                  {n.label}
                </option>
              ))}
            </optgroup>
          </select>
          <button
            onClick={() => void logout()}
            aria-label="Sair"
            className="rounded-control border border-line bg-white px-3"
          >
            <LogOut size={15} />
          </button>
        </div>
        {!membership ? (
          <p className="text-sm text-ink-soft">
            Você ainda não está vinculado a nenhum tenant. Fale com o administrador.
          </p>
        ) : locked ? (
          <ModuleLocked module={locked} />
        ) : (
          children
        )}
      </main>
    </div>
  );
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <SessionProvider>
      <Shell>{children}</Shell>
    </SessionProvider>
  );
}
