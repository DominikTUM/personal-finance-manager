import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { fxRate, get, Json, send } from "../api";
import { CURRENCIES, amountText, fmtDate, fmtEur, fmtMoney, fmtNum, fmtPct, numText, parseAmount as parseIdr, parseNum } from "../format";
import { getLang, t } from "../i18n";

// fx_rate: rate stored with the event; kept on edits as long as amount and currency stay the same
type Draft = { id?: number; name: string; event_date: string; amount: string; currency: string; fx_rate?: number | null; monthly: boolean; duration_months: string; probability: string; active: boolean; notes: string };

const EMPTY: Draft = { name: "", event_date: "", amount: "", currency: "EUR", monthly: false, duration_months: "12", probability: "100", active: true, notes: "" };
// German source texts (label and name): translated when rendered / applied
const PRESETS: [string, Partial<Draft>][] = [
  ["Erbschaft", { name: "Erbschaft", amount: "100000", probability: "70" }],
  ["Hauskauf (EK)", { name: "Hauskauf Eigenkapital", amount: "-200000" }],
  ["Hochzeit", { name: "Hochzeit", amount: "-25000" }],
  ["Kind", { name: "Kind", amount: "-800", monthly: true, duration_months: "216" }],
  ["Auto", { name: "Neues Auto", amount: "-40000" }],
  ["Sabbatical", { name: "Sabbatical (Einkommensausfall)", amount: "-3000", monthly: true, duration_months: "12" }],
];

// event amounts are whole euros: in German, dots are thousands separators ("100.000"); in English "100,000" works via parseNum
const num = (s: string) => (getLang() === "de" ? Number(String(s).replace(/\./g, "").replace(",", ".")) : parseNum(s));
const parseAmount = (s: string, cur: string) => (cur === "IDR" ? parseIdr(s, cur) : num(s));

/** Planned one-off or recurring cash flows used by the Monte Carlo and withdrawal calculators. */
export default function LifeEvents({ compact = false }: { compact?: boolean }) {
  const qc = useQueryClient();
  const list = useQuery<Json[]>({ queryKey: ["events"], queryFn: () => get("/events") });
  const [draft, setDraft] = useState<Draft | null>(null);
  const idr = useQuery({ queryKey: ["fx", "IDR"], queryFn: () => fxRate("IDR"), staleTime: 3600_000, retry: 1 });
  const draftAmount = draft ? parseAmount(draft.amount, draft.currency) : NaN;
  const refresh = () => ["events", "mc", "withdrawal"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
  const save = useMutation({
    mutationFn: (d: Draft) => {
      const body = {
        name: d.name, event_date: d.event_date.length === 7 ? d.event_date + "-01" : d.event_date,
        amount: parseAmount(d.amount, d.currency), currency: d.currency, fx_rate: d.fx_rate ?? null,
        monthly: d.monthly, duration_months: d.monthly ? Math.max(1, Math.round(num(d.duration_months))) : 1,
        probability: Math.min(Math.max(num(d.probability) / 100, 0), 1), active: d.active, notes: d.notes || null,
      };
      return d.id ? send("PUT", `/events/${d.id}`, body) : send("POST", "/events", body);
    },
    onSuccess: () => { setDraft(null); refresh(); },
  });
  const del = useMutation({ mutationFn: (id: number) => send("DELETE", `/events/${id}`), onSuccess: refresh });
  const toggle = useMutation({
    mutationFn: (e: Json) => send("PUT", `/events/${e.id}`, {
      ...e, active: !e.active,
      ...(e.orig_currency ? { amount: e.orig_amount, currency: e.orig_currency, fx_rate: e.fx_rate } : { currency: "EUR" }),
    }),
    onSuccess: refresh,
  });
  const valid = draft && draft.name && /^\d{4}-\d{2}/.test(draft.event_date) && Number.isFinite(draftAmount) && draftAmount !== 0;

  return (
    <div className="card table-wrap">
      <div className="card-head">
        <div>
          <h2 style={{ marginBottom: 2 }}>{t("Lebensereignisse")}</h2>
          <span className="small muted">{t("Einmalige oder laufende Zu- und Abflüsse in heutiger Kaufkraft. Mit Wahrscheinlichkeit < 100 % treten sie nur in einem Teil der Verläufe ein.")}</span>
        </div>
        {!draft && <button onClick={() => setDraft({ ...EMPTY })}>{t("+ Ereignis")}</button>}
      </div>

      {draft && (
        <div className="notice" style={{ marginBottom: 12 }}>
          {!draft.id && (
            <div className="row" style={{ marginBottom: 10 }}>
              <span className="small">{t("Vorlage:")}</span>
              {PRESETS.map(([label, p]) => <button key={label} className="ghost small" onClick={() => setDraft({ ...draft, ...p, ...(p.name ? { name: t(p.name) } : {}) })}>{t(label)}</button>)}
            </div>
          )}
          <div className="row" style={{ rowGap: 10 }}>
            <label className="field">{t("Name")}<input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
            <label className="field">{draft.monthly ? t("Ab Monat") : t("Monat")}<input type="month" value={draft.event_date.slice(0, 7)} onChange={(e) => setDraft({ ...draft, event_date: e.target.value })} /></label>
            <label className="field">{draft.monthly ? t("Betrag / Monat (− = Ausgabe)") : t("Betrag (− = Ausgabe)")}
              <span style={{ display: "flex", alignItems: "center" }}>
                <input className="num-in" value={draft.amount} onChange={(e) => setDraft({ ...draft, amount: e.target.value, fx_rate: null })} />
                <select className="cur-sel" value={draft.currency} aria-label={t("Währung")} onChange={(e) => setDraft({ ...draft, currency: e.target.value, fx_rate: null })}>
                  {CURRENCIES.map((c) => <option key={c} value={c}>{c === "EUR" ? "€" : c}</option>)}
                </select>
              </span>
              {draft.currency === "IDR" && Number.isFinite(draftAmount) && draftAmount !== 0 && (draft.fx_rate || idr.data) &&
                <span className="small muted">{t("≈ {amount} · Kurs {rate} IDR/€", { amount: fmtEur(draftAmount / (draft.fx_rate || idr.data!.per_eur)), rate: fmtNum(Math.round(draft.fx_rate || idr.data!.per_eur)) })}</span>}
            </label>
            <label className="check" style={{ marginTop: 16 }}><input type="checkbox" checked={draft.monthly} onChange={(e) => setDraft({ ...draft, monthly: e.target.checked })} /> {t("monatlich")}</label>
            {draft.monthly && <label className="field">{t("Dauer (Monate)")}<input className="num-in" style={{ width: 90 }} value={draft.duration_months} onChange={(e) => setDraft({ ...draft, duration_months: e.target.value })} /></label>}
            <label className="field">{t("Wahrscheinlichkeit %")}<input className="num-in" style={{ width: 80 }} value={draft.probability} onChange={(e) => setDraft({ ...draft, probability: e.target.value })} /></label>
            <label className="field" style={{ flex: 1, minWidth: 160 }}>{t("Notiz")}<input value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} /></label>
          </div>
          <div className="row" style={{ marginTop: 10 }}>
            <button className="primary" disabled={!valid || save.isPending} onClick={() => save.mutate(draft)}>{t("Speichern")}</button>
            <button className="ghost" onClick={() => setDraft(null)}>{t("Abbrechen")}</button>
          </div>
        </div>
      )}

      {(list.data ?? []).length === 0 && !draft && <div className="empty">{t("Noch keine Ereignisse – z. B. Erbschaft, Hauskauf, Hochzeit oder Kinder.")}</div>}
      {(list.data ?? []).length > 0 && (
        <table>
          <thead><tr><th>{t("Ereignis")}</th><th>{t("Wann")}</th><th className="num">{t("Betrag")}</th>{!compact && <th className="num">{t("Wahrsch.")}</th>}<th className="num">{t("Erwartet gesamt")}</th><th /></tr></thead>
          <tbody>
            {(list.data ?? []).map((e) => (
              <tr key={e.id} className={e.active ? "" : "excluded"}>
                <td>{e.name}{e.notes && <div className="small muted">{e.notes}</div>}</td>
                <td className="small">{fmtDate(e.event_date).slice(3)}{e.monthly && <> · {t("{n} Mon.", { n: e.duration_months })}</>}</td>
                <td className={"num " + (e.amount < 0 ? "neg" : "pos")}>{fmtEur(e.amount)}{e.monthly && <span className="muted small"> {t("/M")}</span>}
                  {e.orig_currency && <div className="small muted">{fmtMoney(e.orig_amount, e.orig_currency)}</div>}</td>
                {!compact && <td className="num">{fmtPct(e.probability)}</td>}
                <td className="num">{fmtEur(e.expected_total)}</td>
                <td className="num" style={{ whiteSpace: "nowrap" }}>
                  <button className="ghost small" title={e.active ? t("Nicht berücksichtigen") : t("Berücksichtigen")} onClick={() => toggle.mutate(e)}>{e.active ? t("aktiv") : t("aus")}</button>
                  <button className="ghost small" onClick={() => setDraft({
                    id: e.id, name: e.name, event_date: e.event_date, monthly: e.monthly,
                    ...(e.orig_currency
                      ? { amount: amountText(e.orig_amount, e.orig_currency), currency: e.orig_currency, fx_rate: e.fx_rate }
                      : { amount: numText(e.amount, 2), currency: "EUR" }),
                    duration_months: String(e.duration_months), probability: String(Math.round(e.probability * 100)), active: e.active, notes: e.notes ?? "",
                  })}>{t("Bearbeiten")}</button>
                  <button className="ghost small danger" onClick={() => confirm(t("„{name}“ löschen? (bleibt im Audit-Log)", { name: e.name })) && del.mutate(e.id)}>×</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
