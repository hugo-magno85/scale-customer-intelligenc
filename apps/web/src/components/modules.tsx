import { MODULE_INFO, type Module } from "@sci/contracts";
import { Lock } from "lucide-react";
import Link from "next/link";

/** Tela de módulo não contratado: explica e leva para a tela inicial. */
export function ModuleLocked({ module }: { module: Module }) {
  const info = MODULE_INFO[module];
  return (
    <div className="mx-auto max-w-xl rounded-card border border-line bg-white px-8 py-12 text-center shadow-card">
      <Lock className="mx-auto text-ink-soft" size={28} />
      <h1 className="mt-4 font-display text-2xl font-medium tracking-[-0.02em]">
        {info.label} não está contratado
      </h1>
      <p className="mt-2 text-sm text-ink-soft">
        {info.tagline} Fale com a Academia Scale para liberar este módulo para a sua empresa.
      </p>
      <Link
        href="/app/inicio"
        className="mt-6 inline-flex rounded-control bg-action px-4 py-2 text-sm font-medium text-white"
      >
        Voltar para o início
      </Link>
    </div>
  );
}
