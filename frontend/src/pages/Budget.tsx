import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { fxRate, get, Json, send } from "../api";
import { Legend, Series, TimeChart } from "../components/charts";
import { amountText, CURRENCIES, fmtDate, fmtEur, fmtMoney, fmtNum, fmtPct, isoToday, KIND_LABELS, parseAmount } from "../format";
import { t, tData } from "../i18n";
import { useTT, useTTParams } from "../timetravel";

const KINDS = ["income", "fixed", "variable", "reserve", "saving"];
// labels are German source texts, translated at render time
const HIST_SERIES: Series[] = [
  { key: "income", label: "Einnahmen", color: "var(--series-1)", step: true },
  { key: "consumption", label: "Konsum", color: "var(--series-2)", step: true },
  { key: "saving", label: "Sparen", color: "var(--series-3)", step: true },
];

export default function Budget() {
  const qc = useQueryClient();
  const p = useTTParams();
  const { asOf, isLive } = useTT();
  const meta = useQuery<Json>({ queryKey: ["meta"], queryFn: () => get("/meta") });
  const [sid, setSid] = useState<number | null>(null);
  const scenario = sid ?? meta.data?.base_scenario;
  const plan = useQuery<Json>({ queryKey: ["plan", scenario, p], queryFn: () => get("/plan", { scenario, ...p }), enabled: !!scenario });
  const compare = useQuery<Json>({ queryKey: ["plan-compare", asOf], queryFn: () => get("/plan/compare", { on: asOf }) });
  const hist = useQuery<Json>({ queryKey: ["plan-hist", scenario], queryFn: () => get("/plan/history", { scenario }), enabled: !!scenario });
  const [validFrom, setValidFrom] = useState(isoToday());
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [newLine, setNewLine] = useState<{ kind: string; name: string; amount: string; currency: string } | null>(null);
  const [curs, setCurs] = useState<Record<number, string>>({});   // entry currency per line (default: the line's own)
  const idr = useQuery({ queryKey: ["fx", "IDR"], queryFn: () => fxRate("IDR"), staleTime: 3600_000, retry: 1 });
  const rateOf = (cur: string) => (cur === "IDR" ? idr.data?.per_eur : 1);
  const [newScenario, setNewScenario] = useState<string | null>(null);
  const [showInactive, setShowInactive] = useState(false);

  const refresh = () => { qc.invalidateQueries({ queryKey: ["plan"] }); qc.invalidateQueries({ queryKey: ["plan-compare"] }); qc.invalidateQueries({ queryKey: ["plan-hist"] }); qc.invalidateQueries({ queryKey: ["changes"] }); };
  const setValue = useMutation({ mutationFn: (b: Json) => send("POST", "/plan/values", { scenario_id: scenario, valid_date: validFrom, ...b }), onSuccess: refresh });
  const createScenario = useMutation({
    mutationFn: (name: string) => send("POST", "/scenarios", { name, parent_id: scenario }),
    onSuccess: (r: Json) => { setNewScenario(null); qc.invalidateQueries({ queryKey: ["meta"] }); setSid(r.id); refresh(); },
  });

  const scenarios: Json[] = meta.data?.scenarios ?? [];
  const sc = scenarios.find((s) => s.id === scenario);
  const parent = sc?.parent_id ? scenarios.find((s) => s.id === sc.parent_id) : null;
  const d = plan.data;
  const histSeries = HIST_SERIES.map((s) => ({ ...s, label: t(s.label) }));
  const lineCur = (ln: Json): string => curs[ln.line_id] ?? ln.orig_currency ?? "EUR";
  /** The line's amount expressed in currency `cur` (stored original if it matches, else converted). */
  const amountIn = (ln: Json, cur: string): number | null => {
    if (cur === "EUR") return ln.monthly_amount;
    if (ln.orig_currency === cur) return ln.orig_amount;
    const r = rateOf(cur);
    return r ? ln.monthly_amount * r : null;
  };
  // keep the stored rate when only the active flag changes
  const keepFx = (ln: Json) => (ln.orig_currency
    ? { monthly_amount: ln.orig_amount, currency: ln.orig_currency, fx_rate: ln.fx_rate }
    : { monthly_amount: ln.monthly_amount, currency: "EUR" });
  const commit = (ln: Json) => {
    const raw = drafts[ln.line_id];
    if (raw === undefined) return;
    const cur = lineCur(ln);
    const v = parseAmount(raw, cur);
    const before = amountIn(ln, cur);
    const tol = cur === "IDR" ? 0.5 : 0.004;
    if (Number.isFinite(v) && (before === null || Math.abs(v - before) > tol)) {
      setValue.mutate({ line_id: ln.line_id, monthly_amount: v, currency: cur, active: true });
    }
    setDrafts((s) => { const n = { ...s }; delete n[ln.line_id]; return n; });
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t("Budget")}</h1>
          <p>{t("Monatlicher Plan · Szenarien speichern nur ihre Abweichungen vom Basisplan.")}</p>
        </div>
        <div className="row">
          <div className="seg">
            {scenarios.map((s) => <button key={s.id} className={s.id === scenario ? "on" : ""} onClick={() => setSid(s.id)}>{tData(s.name)}</button>)}
          </div>
          {newScenario === null
            ? <button onClick={() => setNewScenario("")}>{t("+ Szenario")}</button>
            : <><input autoFocus placeholder={t("Name")} value={newScenario} onChange={(e) => setNewScenario(e.target.value)} />
              <button className="primary" disabled={!newScenario} onClick={() => createScenario.mutate(newScenario)}>{t("Anlegen")}</button></>}
        </div>
      </div>

      {sc && (sc.description || parent) && (
        <div className="notice" style={{ marginBottom: 16 }}>
          {tData(sc.description)}{parent && <> · {t("basiert auf")} <strong>{tData(parent.name)}</strong>{t("; übernommene Zeilen sind grau, eigene Werte überschreiben.")}</>}
        </div>
      )}

      <div className="grid g4" style={{ marginBottom: 16 }}>
        <div className="card stat"><div className="label">{t("Einnahmen netto")}</div><div className="value">{fmtEur(d?.income)}</div></div>
        <div className="card stat"><div className="label">{t("Konsum")}</div><div className="value">{fmtEur(d?.consumption)}</div>
          <div className="sub">{t("fix {fixed} · variabel {variable}", { fixed: fmtEur(d?.totals.fixed), variable: fmtEur(d?.totals.variable) })}</div></div>
        <div className="card stat"><div className="label">{t("Sparen & Investieren")}</div><div className="value">{fmtEur(d?.saving)}</div>
          <div className="sub">{t("Sparquote {pct}", { pct: fmtPct(d?.savings_rate) })}</div></div>
        <div className="card stat"><div className="label">{t("Free Cashflow")}</div>
          <div className={"value " + ((d?.free_cashflow ?? 0) < 0 ? "neg" : "")}>{fmtEur(d?.free_cashflow)}</div>
          <div className="sub">{t("Sparquote inkl. Rest {pct}", { pct: fmtPct(d?.savings_rate_incl_free) })}</div></div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="row" style={{ justifyContent: "space-between" }}>
          <label className="field">{t("Änderungen gültig ab")}<input type="date" value={validFrom} onChange={(e) => setValidFrom(e.target.value)} /></label>
          <div className="row">
            {!isLive && <span className="small muted">{t("Angezeigt: Plan am {date}", { date: fmtDate(asOf) })}</span>}
            <label className="check"><input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> {t("Inaktive Zeilen zeigen")}</label>
          </div>
        </div>
      </div>

      <div className="grid g2" style={{ marginBottom: 16 }}>
        {KINDS.map((k) => {
          const lines: Json[] = (d?.lines ?? []).filter((l: Json) => l.kind === k);
          const total = d?.totals[k] ?? 0;
          return (
            <div className="card table-wrap" key={k}>
              <div className="card-head"><h2>{KIND_LABELS[k]}</h2><strong className="num">{fmtEur(total, 2)}</strong></div>
              <table>
                <tbody>
                  {lines.filter((l) => l.active || (showInactive && !l.inherited)).map((ln) => (
                    <tr key={ln.line_id} className={ln.active ? "" : "excluded"}>
                      <td style={{ color: ln.inherited ? "var(--text-2)" : undefined }}>
                        {ln.name}
                        {!ln.active && <span className="pill" style={{ marginLeft: 6 }}>{t("inaktiv")}</span>}
                        {ln.note && <div className="small muted">{ln.note}</div>}
                        {ln.orig_currency && (
                          <div className="small muted">
                            {t("{amount} · Kurs {rate} {cur}/€", { amount: fmtMoney(ln.orig_amount, ln.orig_currency), rate: fmtNum(Math.round(ln.fx_rate)), cur: ln.orig_currency })}
                            {!ln.inherited && ln.orig_currency === "IDR" && idr.data && Math.abs(idr.data.per_eur / ln.fx_rate - 1) > 0.005 && (
                              <button className="ghost small" style={{ marginLeft: 6 }}
                                title={t("Mit aktuellem Kurs ({rate}) neu umrechnen, gültig ab dem gewählten Datum", { rate: fmtNum(Math.round(idr.data.per_eur)) })}
                                onClick={() => setValue.mutate({ line_id: ln.line_id, monthly_amount: ln.orig_amount, currency: ln.orig_currency, active: ln.active })}>
                                {t("↻ aktueller Kurs")}
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="small muted" title={t("gültig seit")}>{fmtDate(ln.since)}</td>
                      <td className="num" style={{ whiteSpace: "nowrap" }}>
                        {(() => {
                          const cur = lineCur(ln);
                          const a = amountIn(ln, cur);
                          return (
                            <>
                              <input className="num-in" style={{ width: cur === "IDR" ? 120 : 100 }} inputMode="decimal"
                                value={drafts[ln.line_id] ?? (a === null ? "" : amountText(a, cur))}
                                onChange={(e) => setDrafts({ ...drafts, [ln.line_id]: e.target.value })}
                                onBlur={() => commit(ln)} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                                aria-label={t("Betrag {name}", { name: ln.name })} />
                              <select className="cur-sel" value={cur} aria-label={t("Währung {name}", { name: ln.name })}
                                onChange={(e) => { setCurs({ ...curs, [ln.line_id]: e.target.value }); setDrafts((s) => { const n = { ...s }; delete n[ln.line_id]; return n; }); }}>
                                {CURRENCIES.map((c) => <option key={c} value={c}>{c === "EUR" ? "€" : c}</option>)}
                              </select>
                              {cur !== "EUR" && <div className="small muted">≈ {fmtEur(ln.monthly_amount, 2)}</div>}
                            </>
                          );
                        })()}
                      </td>
                      <td className="num">
                        <button className="ghost small" title={ln.active ? t("Deaktivieren") : t("Aktivieren")}
                          onClick={() => setValue.mutate({ line_id: ln.line_id, ...keepFx(ln), active: !ln.active })}>
                          {ln.active ? "×" : "↺"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {newLine?.kind === k ? (
                <div className="row" style={{ marginTop: 10 }}>
                  <input autoFocus placeholder={t("Bezeichnung")} value={newLine.name} onChange={(e) => setNewLine({ ...newLine, name: e.target.value })} />
                  <input className="num-in" placeholder={t("{cur} / Monat", { cur: newLine.currency === "EUR" ? "€" : newLine.currency })} value={newLine.amount} onChange={(e) => setNewLine({ ...newLine, amount: e.target.value })} />
                  <select className="cur-sel" value={newLine.currency} aria-label={t("Währung")} onChange={(e) => setNewLine({ ...newLine, currency: e.target.value })}>
                    {CURRENCIES.map((c) => <option key={c} value={c}>{c === "EUR" ? "€" : c}</option>)}
                  </select>
                  {newLine.currency !== "EUR" && rateOf(newLine.currency) && parseAmount(newLine.amount, newLine.currency) > 0 &&
                    <span className="small muted">≈ {fmtEur(parseAmount(newLine.amount, newLine.currency) / rateOf(newLine.currency)!, 2)}</span>}
                  <button className="primary" disabled={!newLine.name} onClick={() => {
                    setValue.mutate({ name: newLine.name, kind: k, monthly_amount: parseAmount(newLine.amount, newLine.currency) || 0, currency: newLine.currency, active: true });
                    setNewLine(null);
                  }}>{t("Hinzufügen")}</button>
                  <button className="ghost" onClick={() => setNewLine(null)}>{t("Abbrechen")}</button>
                </div>
              ) : <button className="ghost" style={{ marginTop: 8 }} onClick={() => setNewLine({ kind: k, name: "", amount: "", currency: "EUR" })}>{t("+ Zeile")}</button>}
            </div>
          );
        })}
      </div>

      <div className="grid g2">
        <div className="card table-wrap">
          <h2>{t("Szenarien im Vergleich")}</h2>
          <table>
            <thead><tr><th>{t("Szenario")}</th><th className="num">{t("Einnahmen")}</th><th className="num">{t("Konsum")}</th><th className="num">{t("Sparen")}</th><th className="num">{t("Rest")}</th><th className="num">{t("Quote")}</th></tr></thead>
            <tbody>
              {(compare.data ?? []).map((c: Json) => (
                <tr key={c.scenario.id} className="clickable" onClick={() => setSid(c.scenario.id)} style={{ fontWeight: c.scenario.id === scenario ? 600 : undefined }}>
                  <td>{tData(c.scenario.name)}</td><td className="num">{fmtEur(c.income)}</td><td className="num">{fmtEur(c.consumption)}</td>
                  <td className="num">{fmtEur(c.saving)}</td><td className={"num " + (c.free_cashflow < 0 ? "neg" : "")}>{fmtEur(c.free_cashflow)}</td>
                  <td className="num">{fmtPct(c.savings_rate)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="card">
          <div className="card-head"><h2>{t("Plan-Historie {name}", { name: tData(sc?.name) })}</h2><Legend series={histSeries} /></div>
          <TimeChart data={(hist.data ?? []).map((h: Json) => ({ ...h }))} series={histSeries} height={240} />
        </div>
      </div>
    </>
  );
}
