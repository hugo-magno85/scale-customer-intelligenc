"use client";

import type { CrmConnection, CrmCustomerSyncState, CrmPipeline } from "@sci/contracts";
import { Copy, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, ErrorText, Input } from "@/components/ui";
import { api } from "@/lib/api";
import { useApi } from "@/lib/use-api";

const EVENTS = ["ONCRMDEALADD", "ONCRMDEALUPDATE", "ONCRMDEALMOVETOCATEGORY"];

/**
 * Carteira do funil (Bitrix24): escolhe o funil, importa as empresas dos negócios como clientes e
 * configura o webhook de saída para manter a carteira atualizada.
 */
export function CrmPortfolioSync({ conn, onChange }: { conn: CrmConnection; onChange: () => void }) {
  const state = useApi<CrmCustomerSyncState>(`/crm/connections/${conn.id}/customer-sync`);
  const [pipelines, setPipelines] = useState<CrmPipeline[] | null>(null);
  const [hookUrl, setHookUrl] = useState<string | null>(null);
  const [token, setToken] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const running = state.data?.lastSync?.status === "running";

  // Acompanha a importação em andamento
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => void state.reload(), 2500);
    return () => clearInterval(t);
  }, [running, state]);

  async function run<T>(fn: () => Promise<T>, done?: string) {
    setErr(null);
    setOk(null);
    try {
      const r = await fn();
      if (done) setOk(done);
      return r;
    } catch (e) {
      setErr((e as Error).message);
      return null;
    }
  }

  if (conn.status !== "active")
    return (
      <p className="mt-3 text-sm text-ink-soft">
        Carteira do funil: valide a conexão para escolher o funil e importar os clientes.
      </p>
    );

  const s = state.data;
  const last = s?.lastSync;
  return (
    <div className="mt-3 rounded-control border border-line bg-canvas/60 p-3 text-sm">
      <div className="font-medium">Carteira do funil</div>
      <p className="mt-1 text-ink-soft">
        As empresas dos negócios do funil viram clientes da plataforma. As reuniões desses clientes já ficam
        vinculadas ao negócio, e a análise vai para o card. Receita não é importada; o responsável é definido
        pelo e-mail do usuário no Bitrix24.
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {pipelines ? (
          <select
            className="h-9 rounded-control border border-line bg-white px-2.5"
            aria-label="Funil"
            value={conn.settings.syncPipelineId ?? ""}
            onChange={async (e) => {
              const p = pipelines.find((x) => x.id === e.target.value);
              await run(() =>
                api(`/crm/connections/${conn.id}`, {
                  method: "PATCH",
                  json: { settings: { syncPipelineId: p?.id ?? null, syncPipelineName: p?.name ?? null } },
                }),
              );
              onChange();
            }}
          >
            <option value="">Escolha o funil…</option>
            {pipelines.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        ) : (
          <>
            <span className="text-ink-soft">
              Funil: <strong className="text-ink">{conn.settings.syncPipelineName ?? "não escolhido"}</strong>
            </span>
            <Button
              variant="ghost"
              onClick={async () => {
                const r = await run(() => api<CrmPipeline[]>(`/crm/connections/${conn.id}/pipelines`));
                if (r) setPipelines(r);
              }}
            >
              {conn.settings.syncPipelineId ? "Trocar funil" : "Escolher funil"}
            </Button>
          </>
        )}
        <Button
          disabled={!conn.settings.syncPipelineId || running}
          onClick={async () => {
            await run(() => api(`/crm/connections/${conn.id}/customer-sync`, { method: "POST" }));
            await state.reload();
          }}
        >
          <RefreshCw size={14} className={running ? "animate-spin" : ""} aria-hidden />
          {running ? "Importando…" : "Sincronizar agora"}
        </Button>
      </div>

      {last && (
        <div className="mt-2 text-ink-soft">
          {last.status === "succeeded" && (
            <>
              Última importação em {new Date(last.updatedAt).toLocaleString("pt-BR")}: {last.deals} negócios,{" "}
              {last.companies} empresas ({last.created} novos clientes, {last.updated} atualizados
              {last.matchedExisting ? `, ${last.matchedExisting} já cadastrados` : ""}).
              {last.withoutCompany > 0 && ` ${last.withoutCompany} negócios sem empresa foram ignorados.`}
              {(last.cardsCreated > 0 || last.cardsUpdated > 0 || last.cardsArchived > 0) && (
                <>
                  {" "}
                  Funil de negócios: {last.cardsCreated} cards novos, {last.cardsUpdated} atualizados
                  {last.cardsArchived ? `, ${last.cardsArchived} saíram do quadro` : ""}.
                </>
              )}
              {last.truncated && " Limite de 5.000 negócios por importação atingido."}
            </>
          )}
          {last.status === "running" && `Importação em andamento… ${last.deals} negócios lidos até agora.`}
          {last.status === "failed" && <span className="text-risk">Falha na importação: {last.error}</span>}
          {last.ownersUnmatched.length > 0 && (
            <div className="mt-1 text-xs">
              Responsáveis sem usuário na plataforma com o mesmo e-mail (cliente fica sem responsável):{" "}
              {last.ownersUnmatched.join(", ")}.
            </div>
          )}
        </div>
      )}
      {s && (
        <div className="mt-1 text-xs text-ink-soft">
          {s.linkedCustomers} clientes vinculados a este Bitrix24.
        </div>
      )}

      <div className="mt-4 border-t border-line pt-3">
        <div className="font-medium">Atualização automática (webhook de saída)</div>
        <p className="mt-1 text-ink-soft">
          No Bitrix24: Recursos para desenvolvedores → Outros → Webhook de saída. Cole o endereço abaixo,
          marque os eventos {EVENTS.join(", ")} e salve. Depois copie o “Token de aplicação” mostrado pelo
          Bitrix24 e informe aqui.
        </p>
        <div className="mt-2 text-xs text-ink-soft">
          {s?.events.configured
            ? `Endereço gerado · token ${s.events.hasAppToken ? "cadastrado" : "pendente"}${
                s.events.lastEventAt
                  ? ` · último evento em ${new Date(s.events.lastEventAt).toLocaleString("pt-BR")}`
                  : " · nenhum evento recebido ainda"
              }`
            : "Endereço ainda não gerado."}
        </div>
        {hookUrl ? (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <code className="max-w-full break-all rounded bg-white px-2 py-1 text-xs">{hookUrl}</code>
            <Button variant="ghost" onClick={() => void navigator.clipboard?.writeText(hookUrl)}>
              <Copy size={14} aria-hidden /> Copiar
            </Button>
            <span className="text-xs text-ink-soft">Este endereço aparece só agora.</span>
          </div>
        ) : (
          <Button
            variant="ghost"
            className="mt-2"
            onClick={async () => {
              if (
                s?.events.configured &&
                !confirm(
                  "Gerar um novo endereço desativa o anterior. Será preciso atualizar no Bitrix24. Continuar?",
                )
              )
                return;
              const r = await run(() =>
                api<{ url: string }>(`/crm/connections/${conn.id}/events-hook`, { method: "POST" }),
              );
              if (r) setHookUrl(r.url);
              await state.reload();
            }}
          >
            {s?.events.configured ? "Gerar novo endereço" : "Gerar endereço"}
          </Button>
        )}
        {s?.events.configured && (
          <form
            className="mt-2 flex flex-wrap items-end gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              const r = await run(
                () =>
                  api(`/crm/connections/${conn.id}/events-hook/token`, { method: "PUT", json: { token } }),
                "Token guardado cifrado.",
              );
              if (r !== null) setToken("");
              await state.reload();
            }}
          >
            <div className="w-80 max-w-full">
              <Input
                label="Token de aplicação do webhook de saída"
                type="password"
                autoComplete="off"
                value={token}
                onChange={(e) => setToken(e.target.value)}
              />
            </div>
            <Button type="submit" variant="ghost" className="self-end" disabled={token.trim().length < 16}>
              Salvar token
            </Button>
          </form>
        )}
      </div>
      {err && <ErrorText>{err}</ErrorText>}
      {ok && <p className="mt-2 text-healthy">{ok}</p>}
    </div>
  );
}
