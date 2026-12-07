"use client";

import {
  TOUCHPOINT_CHANNEL_LABELS,
  TOUCHPOINT_CHANNELS,
  type CustomerLastContact,
  type Touchpoint,
  type TouchpointChannel,
} from "@sci/contracts";
import { useState, type FormEvent } from "react";
import { contactChannelLabel } from "@/components/inactivity";
import { Button, Card, ErrorText } from "@/components/ui";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import { useApi } from "@/lib/use-api";

/** "2026-12-07T10:30" no fuso do navegador, para o campo datetime-local. */
function localNow() {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}
const fmtDateTime = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });

const field =
  "w-full rounded-control border border-ink-soft/50 bg-white px-3 py-2 text-sm outline-none transition focus:border-ink focus:ring-2 focus:ring-brand/30";

/**
 * Último contato do cliente (reunião realizada ou contato registrado), situação diante da meta e
 * registro de contatos feitos fora do SCI (ligação, WhatsApp, e-mail, visita...).
 */
export function CustomerContactCard({ customerId, onChange }: { customerId: string; onChange?: () => void }) {
  const { can, user } = useSession();
  const last = useApi<CustomerLastContact>(`/customers/${customerId}/last-contact`);
  const list = useApi<Touchpoint[]>(`/customers/${customerId}/touchpoints`);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const l = last.data;

  async function refresh() {
    await Promise.all([last.reload(), list.reload()]);
    onChange?.();
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const when = String(f.get("occurredAt") || "");
    setBusy(true);
    try {
      await api(`/customers/${customerId}/touchpoints`, {
        method: "POST",
        json: {
          channel: f.get("channel") as TouchpointChannel,
          occurredAt: when ? new Date(when).toISOString() : undefined,
          note: String(f.get("note") || "").trim() || null,
        },
      });
      setErr(null);
      setOpen(false);
      await refresh();
    } catch (e2) {
      setErr((e2 as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(t: Touchpoint) {
    setBusy(true);
    try {
      await api(`/customers/${customerId}/touchpoints/${t.id}`, { method: "DELETE" });
      await refresh();
    } catch (e2) {
      setErr((e2 as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const tone = !l
    ? ""
    : l.overGoal
      ? "border-risk bg-risk/10 text-risk"
      : "border-healthy bg-healthy/10 text-healthy";
  return (
    <Card className="mb-4 text-sm">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <div className="text-xs uppercase tracking-wide text-ink-soft">Último contato</div>
        {last.error && <span className="text-ink-soft">{last.error}</span>}
        {l && (
          <>
            <div className="font-medium">
              {l.neverContacted
                ? "Nunca contatado"
                : `${fmtDateTime(l.lastContactAt!)} · ${contactChannelLabel(l.lastContactSource, l.lastContactChannel)}`}
            </div>
            <span className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${tone}`}>
              {l.neverContacted
                ? `${l.daysInactive} dias desde o início da relação`
                : l.daysInactive === 0
                  ? "hoje"
                  : `há ${l.daysInactive} ${l.daysInactive === 1 ? "dia" : "dias"}`}
              {l.overGoal ? ` · acima da meta de ${l.goalDays} dias` : ` · meta ${l.goalDays} dias`}
            </span>
          </>
        )}
        {can("customers.manage") && (
          <Button variant="ghost" className="ml-auto" type="button" onClick={() => setOpen((v) => !v)}>
            {open ? "Cancelar" : "Registrar contato"}
          </Button>
        )}
      </div>

      {open && (
        <form
          onSubmit={submit}
          className="mt-4 grid gap-4 border-t border-line pt-4 sm:grid-cols-[200px_220px_1fr_auto]"
        >
          <label className="block">
            <span className="mb-1 block font-medium text-ink">Canal</span>
            <select name="channel" required defaultValue="call" className={field}>
              {TOUCHPOINT_CHANNELS.map((c) => (
                <option key={c} value={c}>
                  {TOUCHPOINT_CHANNEL_LABELS[c]}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block font-medium text-ink">Quando</span>
            <input
              name="occurredAt"
              type="datetime-local"
              required
              defaultValue={localNow()}
              max={localNow()}
              className={field}
            />
          </label>
          <label className="block">
            <span className="mb-1 block font-medium text-ink">Observação (opcional)</span>
            <input name="note" maxLength={1000} placeholder="Ex.: alinhamento mensal" className={field} />
          </label>
          <div className="flex items-end">
            <Button type="submit" disabled={busy}>
              Salvar
            </Button>
          </div>
        </form>
      )}
      {err && (
        <div className="mt-3">
          <ErrorText>{err}</ErrorText>
        </div>
      )}

      {list.data && list.data.length > 0 && (
        <details className="mt-3">
          <summary className="cursor-pointer text-xs text-ink-soft">
            Contatos registrados ({list.data.length})
          </summary>
          <ul className="mt-2 divide-y divide-line">
            {list.data.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
                <span className="tabular-nums text-ink-soft">{fmtDateTime(t.occurredAt)}</span>
                <span className="font-medium">{TOUCHPOINT_CHANNEL_LABELS[t.channel]}</span>
                {t.note && <span className="min-w-0 flex-1 truncate text-ink-soft">{t.note}</span>}
                <span className="ml-auto text-xs text-ink-soft">{t.createdByName ?? ""}</span>
                {can("customers.manage") && (t.createdBy === user?.id || can("meetings.manage")) && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void remove(t)}
                    className="text-xs text-ink-soft underline hover:text-risk"
                    aria-label={`Apagar contato de ${fmtDateTime(t.occurredAt)}`}
                  >
                    apagar
                  </button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  );
}
