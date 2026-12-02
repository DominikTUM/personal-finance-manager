import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { fxRate, get, Json, send } from "../api";
import { CashflowSankey } from "../components/CashflowSankey";
import { Legend, RankedBars, Series } from "../components/charts";
import { amountText, CURRENCIES, fmtCompact, fmtDate, fmtEur, fmtMoney, fmtNum, fmtPct, isoToday, parseAmount } from "../format";
import { locale, t } from "../i18n";

type Dir = "out" | "in";
type Draft = {
  id?: number; tx_date: string; direction: Dir; amount: string; currency: string; fx_rate?: number | null;
  category: string; description: string; recurring: boolean;
};

const CHART: Series[] = [
  { key: "consumption", label: "Konsum", color: "var(--series-2)" },
  { key: "special", label: "Sonderausgaben", color: "var(--series-4)" },
  { key: "saving", label: "Investiert", color: "var(--series-3)" },
  { key: "income", label: "Einnahmen", color: "var(--series-1)" },
];

const monthOf = (iso: string) => iso.slice(0, 7);
const shiftMonth = (m: string, n: number) => {
  const [y, mo] = m.split("-").map(Number);
  const d = new Date(y, mo - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};
const monthLabel = (m: string, style: "long" | "short" = "long") =>
  new Date(m.slice(0, 7) + "-15T12:00:00").toLocaleDateString(locale(), { month: style, year: style === "long" ? "numeric" : "2-digit" });
const defaultDate = (m: string) => (monthOf(isoToday()) === m ? isoToday() : m + "-01");

/** Actual income and spending: quick entry, monthly dashboard, comparison with the budget plan. */
export default function Tracking() {
  const qc = useQueryClient();
  const [month, setMonth] = useState(monthOf(isoToday()));
  const [tab, setTab] = useState<Dir>("out");
  const [filter, setFilter] = useState<string | null>(null);
  const [flowSpan, setFlowSpan] = useState<"month" | "year">("month");
  const empty = (dir: Dir = "out"): Draft => ({ tx_date: defaultDate(month), direction: dir, amount: "", currency: "EUR", category: "", description: "", recurring: false });
  const [draft, setDraft] = useState<Draft>(empty());
  const [msg, setMsg] = useState<string | null>(null);
  const amountRef = useRef<HTMLInputElement>(null);

  const txs = useQuery<Json[]>({ queryKey: ["tx", month], queryFn: () => get("/tx", { month }) });
  const dash = useQuery<Json>({ queryKey: ["tx-dash", month], queryFn: () => get("/tx/dashboard", { month, months: 12 }) });
  const cats = useQuery<Json>({ queryKey: ["tx-cats"], queryFn: () => get("/tx/categories") });
  const sugg = useQuery<Json[]>({ queryKey: ["tx-sugg"], queryFn: () => get("/tx/suggestions") });
  const idr = useQuery({ queryKey: ["fx", "IDR"], queryFn: () => fxRate("IDR"), staleTime: 3600_000, retry: 1 });

  // a new month: the entry date follows, unless an existing booking is being edited
  useEffect(() => { setDraft((d) => (d.id ? d : { ...d, tx_date: defaultDate(month) })); setFilter(null); }, [month]);

  const refresh = () => ["tx", "tx-dash", "tx-cats", "tx-sugg"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
  const toast = (text: string) => { setMsg(text); setTimeout(() => setMsg(null), 2500); };
  const save = useMutation({
    mutationFn: (d: Draft) => {
      const body = {
        tx_date: d.tx_date, direction: d.direction, amount: parseAmount(d.amount, d.currency), currency: d.currency,
        fx_rate: d.fx_rate ?? null, category: d.category, description: d.description, recurring: d.recurring,
      };
      return d.id ? send("PUT", `/tx/${d.id}`, body) : send("POST", "/tx", body);
    },
    onSuccess: (_r, d) => {
      refresh();
      toast(d.id ? t("Geändert") : t("Gespeichert"));
      // keep date, direction and currency for fast entry of the next booking
      setDraft({ ...empty(d.direction), tx_date: d.tx_date, currency: d.currency });
      if (monthOf(d.tx_date) !== month) setMonth(monthOf(d.tx_date));
      setTimeout(() => amountRef.current?.focus(), 0);
    },
  });
  const del = useMutation({ mutationFn: (id: number) => send("DELETE", `/tx/${id}`), onSuccess: () => { refresh(); toast(t("Gelöscht")); } });
  const copy = useMutation({
    mutationFn: () => send("POST", "/tx/copy-recurring", { month }),
    onSuccess: (r: Json) => { refresh(); toast(t("{n} wiederkehrende Buchungen übernommen", { n: r.copied })); },
  });
  const patchCat = useMutation({ mutationFn: (b: Json) => send("PATCH", `/tx/categories/${b.id}`, b), onSuccess: refresh });

  const months: Json[] = dash.data?.months ?? [];
  const cur = months[months.length - 1];
  const prev = months.slice(0, -1).filter((m) => m.n > 0);
  const avg = (k: string) => (prev.length ? prev.reduce((a, m) => a + (m[k] ?? 0), 0) / prev.length : null);
  const allCats: Json[] = cats.data?.categories ?? [];
  const catsFor = (dir: Dir) => allCats.filter((k) => k.direction === dir && !k.archived);
  const kindOf = (name: string) => allCats.find((k) => k.direction === "out" && k.name === name)?.kind;

  const list = (txs.data ?? []).filter((x) => x.direction === tab && (!filter || x.category === filter));
  const tabTotal = list.reduce((a, x) => a + x.amount, 0);
  const amount = parseAmount(draft.amount, draft.currency);
  const valid = draft.category.trim() && Number.isFinite(amount) && amount !== 0 && /^\d{4}-\d{2}-\d{2}$/.test(draft.tx_date);
  const rate = draft.currency === "IDR" ? draft.fx_rate || idr.data?.per_eur : 1;
  const hasRecurringPrev = (txs.data ?? []).length === 0;

  const catBars = useMemo(() => Object.entries(cur?.by_category ?? {})
    .filter(([name]) => kindOf(name) !== "saving")
    .map(([label, value]) => ({ label: t(label), value: value as number }))
    .sort((a, b) => b.value - a.value), [cur, allCats]);  // eslint-disable-line react-hooks/exhaustive-deps

  const pickSuggestion = (desc: string) => {
    const s = (sugg.data ?? []).find((x) => x.description.toLowerCase() === desc.toLowerCase() && x.direction === draft.direction);
    setDraft((d) => ({ ...d, description: desc, category: d.category || (s?.category ?? "") }));
  };
  const edit = (x: Json) => {
    setDraft({
      id: x.id, tx_date: x.tx_date, direction: x.direction, recurring: x.recurring, category: x.category, description: x.description,
      ...(x.orig_currency ? { amount: amountText(x.orig_amount, x.orig_currency), currency: x.orig_currency, fx_rate: x.fx_rate } : { amount: amountText(x.amount, "EUR"), currency: "EUR" }),
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const chartSeries = CHART.map((s) => ({ ...s, label: t(s.label) }));
  const chartData = months.map((m) => ({ ...m, label: monthLabel(m.month, "short") }));

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t("Ausgaben")}</h1>
          <p>{t("Tatsächliche Einnahmen und Ausgaben je Monat · Investiert zählt als Sparen, Sonderausgaben (z. B. Hochzeit) getrennt vom laufenden Konsum.")}</p>
        </div>
        <div className="row">
          <button className="ghost" aria-label={t("Vormonat")} onClick={() => setMonth(shiftMonth(month, -1))}>‹</button>
          <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} aria-label={t("Monat")} />
          <button className="ghost" aria-label={t("Nächster Monat")} onClick={() => setMonth(shiftMonth(month, 1))}>›</button>
          {month !== monthOf(isoToday()) && <button className="ghost small" onClick={() => setMonth(monthOf(isoToday()))}>{t("Heute")}</button>}
        </div>
      </div>

      <div className="grid g4" style={{ marginBottom: 16 }}>
        <div className="card stat"><div className="label">{t("Einnahmen {month}", { month: monthLabel(month) })}</div><div className="value">{fmtEur(cur?.income)}</div>
          <div className="sub">{t("passiv {v}", { v: fmtEur(cur?.income_passive) })}{avg("income") !== null && <span>{t("Ø {v}", { v: fmtEur(avg("income")) })}</span>}</div></div>
        <div className="card stat"><div className="label">{t("Konsum")}</div><div className="value">{fmtEur(cur?.consumption)}</div>
          <div className="sub">
            {cur?.plan_consumption != null && cur.n > 0 && (
              <span>{t("Plan {v}", { v: fmtEur(cur.plan_consumption) })} ·{" "}
                <span className={cur.consumption > cur.plan_consumption ? "neg" : "pos"}>
                  {t(cur.consumption > cur.plan_consumption ? "{v} drüber" : "{v} drunter", { v: fmtEur(Math.abs(cur.consumption - cur.plan_consumption)) })}
                </span>
              </span>
            )}
            {(cur?.special ?? 0) > 0 && <span>{t("+ Sonder {v}", { v: fmtEur(cur.special) })}</span>}
          </div></div>
        <div className="card stat"><div className="label">{t("Investiert")}</div><div className="value">{fmtEur(cur?.saving)}</div>
          <div className="sub">{t("Sparquote {pct}", { pct: fmtPct(cur?.savings_rate) })}{cur?.plan_saving != null && <span>{t("Plan {v}", { v: fmtEur(cur.plan_saving) })}</span>}</div></div>
        <div className="card stat"><div className="label">{t("Rest (Einnahmen − alles)")}</div>
          <div className={"value " + ((cur?.rest ?? 0) < 0 ? "neg" : "")}>{fmtEur(cur?.rest)}</div>
          <div className="sub">{t("Sparquote inkl. Rest {pct}", { pct: fmtPct(cur?.savings_rate_incl_rest) })}</div></div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-head">
          <h2>{draft.id ? t("Buchung bearbeiten") : t("Neue Buchung")}</h2>
          <div className="seg">
            <button className={draft.direction === "out" ? "on" : ""} onClick={() => setDraft({ ...draft, direction: "out", category: "" })}>{t("Ausgabe")}</button>
            <button className={draft.direction === "in" ? "on" : ""} onClick={() => setDraft({ ...draft, direction: "in", category: "" })}>{t("Einnahme")}</button>
          </div>
        </div>
        <form className="row" style={{ rowGap: 10, alignItems: "flex-end" }} onSubmit={(e) => { e.preventDefault(); if (valid) save.mutate(draft); }}>
          <label className="field">{t("Datum")}<input type="date" value={draft.tx_date} onChange={(e) => setDraft({ ...draft, tx_date: e.target.value })} /></label>
          <label className="field" style={{ flex: 1, minWidth: 180 }}>{t("Beschreibung")}
            <input list="tx-desc" value={draft.description} placeholder={t("z. B. Rewe")} autoFocus
              onChange={(e) => setDraft({ ...draft, description: e.target.value })} onBlur={(e) => pickSuggestion(e.target.value)} />
            <datalist id="tx-desc">
              {(sugg.data ?? []).filter((s) => s.direction === draft.direction).map((s) => <option key={s.description} value={s.description}>{t(s.category)}</option>)}
            </datalist>
          </label>
          <label className="field">{t("Betrag")}
            <span style={{ display: "flex", alignItems: "center" }}>
              <input ref={amountRef} className="num-in" inputMode="decimal" value={draft.amount} placeholder={draft.currency === "IDR" ? "150000" : amountText(0, "EUR")}
                onChange={(e) => setDraft({ ...draft, amount: e.target.value, fx_rate: null })} />
              <select className="cur-sel" value={draft.currency} aria-label={t("Währung")} onChange={(e) => setDraft({ ...draft, currency: e.target.value, fx_rate: null })}>
                {CURRENCIES.map((c) => <option key={c} value={c}>{c === "EUR" ? "€" : c}</option>)}
              </select>
            </span>
          </label>
          <label className="field">{t("Kategorie")}
            <input list="tx-cats" value={draft.category} placeholder={t("wählen oder neu")} style={{ width: 160 }}
              onChange={(e) => setDraft({ ...draft, category: e.target.value })} />
            <datalist id="tx-cats">{catsFor(draft.direction).map((k) => <option key={k.id} value={k.name} />)}</datalist>
          </label>
          <label className="check" title={t("Wird mit „Wiederkehrende übernehmen“ in den Folgemonat kopiert (Miete, Versicherung, Abos)")}>
            <input type="checkbox" checked={draft.recurring} onChange={(e) => setDraft({ ...draft, recurring: e.target.checked })} /> {t("monatlich")}
          </label>
          <button className="primary" type="submit" disabled={!valid || save.isPending}>{draft.id ? t("Ändern") : t("Speichern")}</button>
          {draft.id && <button type="button" className="ghost" onClick={() => setDraft(empty(draft.direction))}>{t("Abbrechen")}</button>}
        </form>
        <div className="small muted" style={{ marginTop: 8, minHeight: 18 }}>
          {draft.currency !== "EUR" && Number.isFinite(amount) && amount !== 0 && rate
            ? <>{t("≈ {amount} · Kurs {rate} IDR/€ {state}", { amount: fmtEur(amount / rate, 2), rate: fmtNum(Math.round(rate)), state: draft.fx_rate ? t("(gespeichert)") : t("(am Buchungstag)") })}</>
            : draft.category && !catsFor(draft.direction).some((k) => k.name.toLowerCase() === draft.category.trim().toLowerCase())
              ? <>{t("Neue Kategorie „{name}“ wird angelegt (Art unten unter „Kategorien“ einstellbar).", { name: draft.category.trim() })}</>
              : <>{t("Enter speichert · Beschreibung wählt die zuletzt benutzte Kategorie vor.")}</>}
        </div>
      </div>

      <div className="grid g2" style={{ marginBottom: 16 }}>
        <div className="card">
          <div className="card-head"><h2>{t("Konsum nach Kategorie")}</h2><span className="small muted">{t("{month} · ohne Investiert", { month: monthLabel(month) })}</span></div>
          {catBars.length ? <RankedBars items={catBars} /> : <div className="empty">{t("Keine Ausgaben in diesem Monat.")}</div>}
        </div>
        <div className="card">
          <div className="card-head"><h2>{t("Letzte 12 Monate")}</h2><Legend series={chartSeries} /></div>
          <ResponsiveContainer width="100%" height={260}>
            <ComposedChart data={chartData} margin={{ top: 6, right: 6, left: 0, bottom: 0 }}
              onClick={(e: Json) => e?.activePayload?.[0] && setMonth(monthOf(e.activePayload[0].payload.month))}>
              <CartesianGrid stroke="var(--grid)" vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 12, fill: "var(--text-2)" }} axisLine={{ stroke: "var(--axis)" }} tickLine={false} />
              <YAxis tickFormatter={(v) => fmtCompact(v)} tick={{ fontSize: 12, fill: "var(--text-2)" }} axisLine={false} tickLine={false} width={44} />
              <Tooltip cursor={{ fill: "var(--surface-2)" }} content={<MonthTip />} />
              <Bar dataKey="consumption" stackId="s" fill="var(--series-2)" />
              <Bar dataKey="special" stackId="s" fill="var(--series-4)" />
              <Bar dataKey="saving" stackId="s" fill="var(--series-3)" radius={[3, 3, 0, 0]} />
              <Line dataKey="income" stroke="var(--series-1)" strokeWidth={2} dot={{ r: 2.5 }} type="monotone" />
            </ComposedChart>
          </ResponsiveContainer>
          <div className="small muted">{t("Balken anklicken öffnet den Monat.")}</div>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-head">
          <h2>{t("Geldfluss")}</h2>
          <div className="row">
            <span className="small muted">{flowSpan === "month" ? monthLabel(month) : `${monthLabel(months[0]?.month ?? month, "short")} – ${monthLabel(month, "short")}`}</span>
            <div className="seg">
              <button className={flowSpan === "month" ? "on" : ""} onClick={() => setFlowSpan("month")}>{t("Monat")}</button>
              <button className={flowSpan === "year" ? "on" : ""} onClick={() => setFlowSpan("year")}>{t("12 Monate")}</button>
            </div>
          </div>
        </div>
        <div className="table-wrap" style={{ overflowY: "hidden" }}><div style={{ minWidth: 760 }}>
          <CashflowSankey months={flowSpan === "month" ? (cur ? [cur] : []) : months} kindOf={kindOf} />
        </div></div>
        <div className="small muted">{t("Einnahmen links, wohin das Geld geht rechts. Gibst du mehr aus als reinkommt, erscheint die Differenz als „Aus Ersparnissen“. Erstattungen (negative Kategorien) sind nicht enthalten.")}</div>
      </div>

      <div className="card table-wrap" style={{ marginBottom: 16 }}>
        <div className="card-head">
          <div className="row">
            <div className="seg">
              <button className={tab === "out" ? "on" : ""} onClick={() => { setTab("out"); setFilter(null); }}>{t("Ausgaben")}</button>
              <button className={tab === "in" ? "on" : ""} onClick={() => { setTab("in"); setFilter(null); }}>{t("Einnahmen")}</button>
            </div>
            {filter && <button className="ghost small" onClick={() => setFilter(null)}>{t("Filter: {name} ×", { name: t(filter) })}</button>}
          </div>
          <div className="row">
            <strong className="num">{t("{n} Buchungen · {sum}", { n: list.length, sum: fmtEur(tabTotal, 2) })}</strong>
            <button onClick={() => copy.mutate()} disabled={copy.isPending}
              title={t("Als „monatlich“ markierte Buchungen des Vormonats übernehmen, sofern noch nicht vorhanden")}>
              {t("Wiederkehrende aus {month} übernehmen", { month: monthLabel(shiftMonth(month, -1), "short") })}
            </button>
          </div>
        </div>
        {list.length === 0 ? (
          <div className="empty">{hasRecurringPrev ? t("Noch nichts gebucht – oben erfassen oder wiederkehrende Buchungen aus dem Vormonat übernehmen.") : t("Keine Buchungen.")}</div>
        ) : (
          <table>
            <thead><tr><th>{t("Datum")}</th><th>{t("Beschreibung")}</th><th>{t("Kategorie")}</th><th className="num">{t("Betrag")}</th><th /></tr></thead>
            <tbody>
              {list.map((x) => (
                <tr key={x.id} className={"clickable" + (draft.id === x.id ? " selected" : "")} onClick={() => edit(x)}>
                  <td className="small muted">{fmtDate(x.tx_date)}</td>
                  <td>{x.description || <span className="muted">—</span>}{x.recurring && <span className="pill" style={{ marginLeft: 6 }}>{t("monatlich")}</span>}</td>
                  <td><button className="ghost small" onClick={(e) => { e.stopPropagation(); setFilter(x.category); }}>{t(x.category)}</button></td>
                  <td className="num">{fmtEur(x.amount, 2)}{x.orig_currency && <div className="small muted">{fmtMoney(x.orig_amount, x.orig_currency)}</div>}</td>
                  <td className="num"><button className="ghost small danger" aria-label={t("Löschen")}
                    onClick={(e) => { e.stopPropagation(); if (confirm(t("„{name}“ ({amount}) löschen?", { name: x.description || t(x.category), amount: fmtEur(x.amount, 2) }))) del.mutate(x.id); }}>×</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="grid g2">
        <div className="card table-wrap">
          <h2>{t("Monate im Vergleich")}</h2>
          <table>
            <thead><tr><th>{t("Monat")}</th><th className="num">{t("Einnahmen")}</th><th className="num">{t("Konsum")}</th><th className="num">{t("Plan")}</th><th className="num">{t("Sonder")}</th><th className="num">{t("Investiert")}</th><th className="num">{t("Quote")}</th></tr></thead>
            <tbody>
              {[...months].reverse().filter((m) => m.n > 0).map((m) => (
                <tr key={m.month} className="clickable" onClick={() => setMonth(monthOf(m.month))} style={{ fontWeight: monthOf(m.month) === month ? 600 : undefined }}>
                  <td>{monthLabel(m.month)}</td>
                  <td className="num">{fmtEur(m.income)}</td>
                  <td className={"num " + (m.plan_consumption != null && m.consumption > m.plan_consumption ? "neg" : "")}>{fmtEur(m.consumption)}</td>
                  <td className="num muted">{fmtEur(m.plan_consumption)}</td>
                  <td className="num">{m.special ? fmtEur(m.special) : ""}</td>
                  <td className="num">{fmtEur(m.saving)}</td>
                  <td className="num">{fmtPct(m.savings_rate)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {prev.length > 0 && <p className="small muted">{t("Ø der Vormonate: Konsum {consumption} · Investiert {saving} · Einnahmen {income}", { consumption: fmtEur(avg("consumption")), saving: fmtEur(avg("saving")), income: fmtEur(avg("income")) })}</p>}
        </div>
        <details className="card">
          <summary><strong>{t("Kategorien")}</strong> <span className="small muted">{t("– Art bestimmt, wo eine Kategorie im Dashboard zählt")}</span></summary>
          {(["out", "in"] as Dir[]).map((dir) => (
            <table key={dir} style={{ marginTop: 10 }}>
              <thead><tr><th>{dir === "out" ? t("Ausgaben") : t("Einnahmen")}</th><th>{t("Art")}</th><th className="num">{t("Buchungen")}</th><th /></tr></thead>
              <tbody>
                {allCats.filter((k) => k.direction === dir).map((k) => (
                  <tr key={k.id} className={k.archived ? "excluded" : ""}>
                    <td>{t(k.name)}</td>
                    <td>
                      <select value={k.kind} onChange={(e) => patchCat.mutate({ id: k.id, kind: e.target.value })} aria-label={t("Art {name}", { name: t(k.name) })}>
                        {Object.entries(dir === "out" ? cats.data?.out_kinds ?? {} : cats.data?.in_kinds ?? {}).map(([v, l]) => <option key={v} value={v}>{t(l as string)}</option>)}
                      </select>
                    </td>
                    <td className="num">{k.n}</td>
                    <td className="num"><button className="ghost small" title={k.archived ? t("Wieder anbieten") : t("Nicht mehr zur Auswahl anbieten")}
                      onClick={() => patchCat.mutate({ id: k.id, archived: !k.archived })}>{k.archived ? "↺" : t("ausblenden")}</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          ))}
        </details>
      </div>
      {msg && <div className="toast">{msg}</div>}
    </>
  );
}

function MonthTip({ active, payload }: Json) {
  if (!active || !payload?.length) return null;
  const m = payload[0].payload;
  return (
    <div className="tt">
      <div className="tt-date">{monthLabel(m.month)}</div>
      {CHART.map((s) => (
        <div className="tt-row" key={s.key}>
          <span className="row" style={{ gap: 6 }}><i className="key" style={{ background: s.color }} />{t(s.label)}</span>
          <strong>{fmtEur(m[s.key])}</strong>
        </div>
      ))}
      {m.plan_consumption != null && <div className="small" style={{ opacity: .75, marginTop: 4 }}>{t("Plan-Konsum {v}", { v: fmtEur(m.plan_consumption) })}</div>}
    </div>
  );
}
