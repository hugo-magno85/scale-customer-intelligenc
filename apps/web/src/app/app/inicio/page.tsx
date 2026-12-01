"use client";

import { MODULE_INFO, MODULES, type Module } from "@sci/contracts";
import { ArrowRight, Check, HeartPulse, Lock, Mic } from "lucide-react";
import Link from "next/link";
import { MODULE_HOME } from "@/lib/navigation";
import { useSession } from "@/lib/session";

const ICONS: Record<Module, typeof Mic> = { assistant: Mic, hub: HeartPulse };

/** Tela inicial: os dois módulos lado a lado, cada um com a sua entrada. */
export default function HomePage() {
  const { user, membership, hasModule } = useSession();
  const first = user.name.split(" ")[0];
  return (
    <div className="mx-auto max-w-5xl">
      <div className="mb-8">
        <p className="text-sm text-ink-soft">{membership?.tenantName}</p>
        <h1 className="mt-1 font-display text-[32px] font-medium leading-tight tracking-[-0.025em]">
          Olá, {first}. Por onde vamos começar?
        </h1>
      </div>
      <div className="grid gap-5 md:grid-cols-2">
        {MODULES.map((m) => {
          const info = MODULE_INFO[m];
          const on = hasModule(m);
          const Icon = ICONS[m];
          return (
            <section
              key={m}
              aria-label={info.label}
              className={`flex flex-col rounded-card border bg-white p-6 shadow-card ${
                on ? "border-line" : "border-dashed border-line opacity-80"
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <span
                  className={`grid h-11 w-11 place-items-center rounded-control ${
                    on ? "bg-brand text-white" : "bg-track text-ink-soft"
                  }`}
                >
                  <Icon size={20} />
                </span>
                <span
                  className={`rounded-tag px-2 py-0.5 text-xs font-medium ${
                    on ? "bg-brand-soft text-brand" : "bg-track text-ink-soft"
                  }`}
                >
                  {on ? "Contratado" : "Não contratado"}
                </span>
              </div>
              <h2 className="mt-4 font-display text-2xl font-medium tracking-[-0.02em]">{info.label}</h2>
              <p className="mt-1 text-sm text-ink-soft">{info.tagline}</p>
              <ul className="mt-4 flex-1 space-y-2 text-sm">
                {info.features.map((f) => (
                  <li key={f} className="flex gap-2">
                    <Check
                      size={16}
                      className={on ? "mt-0.5 shrink-0 text-brand" : "mt-0.5 shrink-0 text-ink-soft"}
                    />
                    <span>{f}</span>
                  </li>
                ))}
              </ul>
              {on ? (
                <Link
                  href={MODULE_HOME[m]}
                  className="mt-6 inline-flex items-center justify-center gap-2 rounded-control bg-action px-4 py-2.5 text-sm font-medium text-white"
                >
                  Abrir {info.label} <ArrowRight size={16} />
                </Link>
              ) : (
                <div className="mt-6 flex items-center gap-2 rounded-control bg-canvas px-4 py-2.5 text-sm text-ink-soft">
                  <Lock size={15} /> Fale com a Academia Scale para liberar este módulo.
                </div>
              )}
            </section>
          );
        })}
      </div>
      <p className="mt-6 text-sm text-ink-soft">
        Carteira de clientes, integrações e configurações ficam disponíveis nos dois módulos.
      </p>
    </div>
  );
}
