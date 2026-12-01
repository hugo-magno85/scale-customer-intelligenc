"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button, ErrorText, Input } from "@/components/ui";
import { api, ApiError } from "@/lib/api";

export default function LoginPage() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      await api("/auth/login", {
        method: "POST",
        tenant: false,
        json: { email: form.get("email"), password: form.get("password") },
      });
      const next = new URLSearchParams(location.search).get("next");
      router.replace(next && next.startsWith("/") && !next.startsWith("//") ? next : "/app/dashboard");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível entrar");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-screen lg:grid-cols-2">
      <section className="relative hidden flex-col justify-between bg-night p-12 text-canvas lg:flex">
        <span className="logo-gradient-v absolute inset-y-0 left-0 w-[6px]" aria-hidden />
        <div className="font-display text-xl font-medium tracking-[-0.02em]">
          Academia <span className="destaque !font-display !not-italic font-semibold">Scale</span>
        </div>
        <div>
          <div className="text-xs font-medium uppercase tracking-[0.18em] text-night-text">
            Retenção · Churn · Expansão de receita
          </div>
          <h1 className="mt-4 font-display text-5xl font-medium leading-[1.05] tracking-[-0.035em]">
            Cada conversa vira <span className="destaque">inteligência.</span>
          </h1>
          <p className="mt-5 max-w-md text-lg leading-relaxed text-night-text">
            Scale Customer Intelligence. Transforme cada reunião em diagnóstico e cada diagnóstico em ação
            para proteger a receita.
          </p>
        </div>
        <p className="text-xs text-night-text">www.academiascale.com.br</p>
      </section>
      <section className="flex items-center justify-center p-6">
        <form onSubmit={onSubmit} className="w-full max-w-sm space-y-4">
          <div>
            <h2 className="font-display text-[28px] font-medium tracking-[-0.025em]">Entrar</h2>
            <p className="mt-1 text-sm text-ink-soft">Acesse a sua carteira e as análises das reuniões.</p>
          </div>
          {error && <ErrorText>{error}</ErrorText>}
          <Input label="E-mail" name="email" type="email" autoComplete="email" required />
          <Input label="Senha" name="password" type="password" autoComplete="current-password" required />
          <Button type="submit" disabled={busy} className="w-full justify-center">
            {busy ? "Entrando…" : "Entrar"}
          </Button>
        </form>
      </section>
    </main>
  );
}
