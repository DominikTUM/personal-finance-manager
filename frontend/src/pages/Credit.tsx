import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { get, Json, send } from "../api";
import { Legend, Series, TimeChart } from "../components/charts";
import { fmtDate, fmtEur, fmtMonth, fmtPct } from "../format";
import { useTT, useTTParams } from "../timetravel";

const parse = (s: string) => Number(s.replace(/\./g, "").replace(",", ".").replace("%", "").trim());

/** Number input that commits on blur / Enter. `pct` shows 0.7 as "70". */
function Num({ value, onCommit, pct, width = 90, placeholder, decimals }: {
  value: number | null | undefined; onCommit: (v: number | null) => void; pct?: boolean; width?: number;
  placeholder?: string; decimals?: number;
}) {
  const [d, setD] = useState<string | null>(null);
  const shown = value === null || value === undefined ? "" :
    (pct ? value * 100 : value).toLocaleString("de-DE", { maximumFractionDigits: decimals ?? (pct ? 2 : 0) });
  return (
    <input className="num-in" style={{ width }} value={d ?? shown} placeholder={placeholder}
      onChange={(e) => setD(e.target.value)}
      onBlur={() => {
        if (d === null) return;
        if (d.trim() === "") onCommit(null);
        else { const v = parse(d); if (Number.isFinite(v)) onCommit(pct ? v / 100 : v); }
        setD(null);
      }}
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} />
  );
}

const STATUS_PILL: Record<string, string> = { ok: "ok", caution: "warn", danger: "bad", exceeded: "bad", none: "" };

const PARAMS: [string, string, boolean, string][] = [
  ["confidence", "Konfidenzniveau", true, "einseitig – so sicher soll der Kredit einen Stress-Rückgang überstehen"],
  ["reaction_days", "Reaktionszeit (Handelstage)", false, "Zeit, um nachzuschießen oder zu tilgen"],
  ["stress_factor", "Volatilitäts-Stressfaktor", false, "Krisen-Volatilität als Vielfaches der normalen"],
  ["rho", "Korrelation (Standard)", true, "für Paare ohne gemeinsame Kurshistorie"],
  ["stress_cut", "Kürzung Beleihungswerte im Stress", true, "Scalable darf Beleihungswerte jederzeit senken"],
  ["buffer", "Sicherheitspuffer", true, "Abschlag auf den maximalen Kredit"],
  ["personal_cap", "Persönliche Grenze (Kredit / Depot)", true, "harte Obergrenze unabhängig vom Modell"],
  ["fx_haircut", "Abschlag Fremdwährung", true, "Prozentpunkte weniger Beleihungswert"],
  ["ref_vol", "Referenz-Volatilität Aktien", true, "für die Crashtests"],
  ["rate", "Kreditzins p. a.", true, "variabel – aktuellen Satz in der App prüfen"],
];

function Gauge({ d }: { d: Json }) {
  const max = Math.max(d.credit_line, d.loan, 1);
  const pos = (v: number) => `${Math.min(100, (v / max) * 100)}%`;
  const marks: [number, string, string][] = [
    [d.realistic.max_safe_loan, "sicher", "var(--good)"],
    [d.realistic.max_loan, "Margin Call ab Stress", "var(--warning)"],
    [d.credit_line_cut, "Linie gekürzt", "var(--critical)"],
  ];
  return (
    <div style={{ margin: "26px 0 30px" }}>
      <div style={{ position: "relative", height: 14, background: "var(--surface-2)", borderRadius: 7 }}>
        <div style={{ width: pos(d.loan), height: "100%", background: "var(--series-1)", borderRadius: 7, minWidth: d.loan > 0 ? 3 : 0 }} />
        {marks.map(([v, l, c], i) => (
          <div key={l} style={{ position: "absolute", left: pos(v), top: -4, bottom: -4, width: 2, background: c }}>
            <span className="small" style={{ position: "absolute", [i % 2 ? "top" : "bottom"]: 20, transform: "translateX(-50%)", whiteSpace: "nowrap", color: "var(--text-2)" }}>
              {l} {fmtEur(v)}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function SensTable({ t, rowFmt, colFmt, rowLabel, colLabel, current }: {
  t: Json; rowFmt: (v: number) => string; colFmt: (v: number) => string; rowLabel: string; colLabel: string;
  current: [number, number];
}) {
  return (
    <div className="table-wrap">
      <table>
        <thead><tr><th>{rowLabel} ↓ / {colLabel} →</th>{t.cols.map((c: number) => <th key={c} className="num">{colFmt(c)}</th>)}</tr></thead>
        <tbody>{t.rows.map((r: number, i: number) => (
          <tr key={r}><td className="muted">{rowFmt(r)}</td>
            {t.values[i].map((v: number, j: number) => {
              const on = Math.abs(r - current[0]) < 1e-9 && Math.abs(t.cols[j] - current[1]) < 1e-9;
              return <td key={j} className="num" style={on ? { fontWeight: 700, background: "var(--accent-soft)" } : undefined}>{fmtEur(v)}</td>;
            })}
          </tr>))}
        </tbody>
      </table>
    </div>
  );
}

const HIST: Series[] = [
  { key: "credit_line", label: "Kreditlinie", color: "var(--series-1)" },
  { key: "max_safe_loan", label: "Max. sicherer Kredit", color: "var(--series-3)" },
  { key: "drawn", label: "Gezogen", color: "var(--series-2)", step: true },
];

export default function Credit() {
  const tt = useTTParams();
  const { isLive } = useTT();
  const qc = useQueryClient();
  const [loan, setLoan] = useState<number | null>(null);
  const meta = useQuery<Json>({ queryKey: ["meta"], queryFn: () => get("/meta") });
  const q = useQuery<Json>({
    queryKey: ["credit", tt, loan], queryFn: () => get("/credit", { ...tt, loan: loan ?? undefined }),
    placeholderData: keepPreviousData,
  });
  const d = q.data;
  const stored: Json = meta.data?.settings?.credit ?? {};

  const save = async (patch: Json) => {
    await send("PUT", "/settings/credit", { value: { ...stored, ...patch } });
    await qc.invalidateQueries({ queryKey: ["meta"] });
    await qc.invalidateQueries({ queryKey: ["credit"] });
  };
  const savePos = (id: number, patch: Json) => {
    const all = { ...(stored.positions ?? {}) };
    const cur = { ...(all[String(id)] ?? {}), ...patch };
    for (const k of Object.keys(cur)) if (cur[k] === null) delete cur[k];
    all[String(id)] = cur;
    return save({ positions: all });
  };

  if (!d) return <div className="empty">{q.error ? String(q.error) : "Lade…"}</div>;
  const st = d.status;
  const p = d.params;
  const r = d.realistic, c = d.conservative;
  const capBinds = r.safe_loan > d.personal_cap;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Kredit</h1>
          <p>Wie viel kann ich mit Scalable Credit gegen mein Scalable-Depot leihen, ohne einen Margin Call zu riskieren? Stand {fmtDate(d.date)}.</p>
        </div>
      </div>

      {!d.positions.length && <div className="notice" style={{ marginBottom: 16 }}>Keine Positionen mit Institut „Scalable“ an diesem Tag.</div>}

      <div className="grid g4" style={{ marginBottom: 16, opacity: q.isFetching ? 0.7 : 1 }}>
        <div className="card stat hero"><div className="label">Max. sicherer Kredit</div>
          <div className="value">{fmtEur(r.max_safe_loan)}</div>
          <div className="sub">{capBinds ? `begrenzt durch deine ${fmtPct(p.personal_cap)}-Grenze` : "begrenzt durch den Stresstest"}</div></div>
        <div className="card stat"><div className="label">Kreditlinie</div>
          <div className="value">{fmtEur(d.credit_line)}</div>
          <div className="sub">gekürzt im Stress: {fmtEur(d.credit_line_cut)} · Depot {fmtEur(d.value)}</div></div>
        <div className="card stat"><div className="label">{d.loan_source === "gezogen" ? "Gezogener Kredit" : "Geplanter Kredit"}</div>
          <div className="value">{fmtEur(d.loan)}</div>
          <div className="sub"><span className={"pill " + STATUS_PILL[st.key]}>{st.label}</span>
            {d.loan > 0 && <>Auslastung {fmtPct(d.loan / Math.max(r.max_safe_loan, 1))}</>}</div></div>
        <div className="card stat"><div className="label">Zinskosten</div>
          <div className="value">{fmtEur(d.interest.monthly_cost, 2)}<span className="small muted"> / Monat</span></div>
          <div className="sub">{fmtEur(d.interest.annual_cost)} p. a. bei {fmtPct(d.interest.rate)}</div></div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-head">
          <h2>Kredit prüfen</h2>
          <div className="row">
            <span className="small muted">Betrag</span>
            <Num value={d.loan} width={120} onCommit={(v) => setLoan(v)} />
            {loan !== null && <button className="ghost small" onClick={() => setLoan(null)}>gezogen: {fmtEur(d.drawn)}</button>}
            <button className="ghost small" onClick={() => setLoan(Math.floor(r.max_safe_loan / 100) * 100)}>sicheres Maximum</button>
          </div>
        </div>
        <p style={{ margin: 0 }}><span className={"pill " + STATUS_PILL[st.key]}>{st.label}</span> {st.text}</p>
        <Gauge d={d} />
        <div className="table-wrap">
          <table>
            <thead><tr><th></th><th className="num">realistisch</th><th className="num">konservativ (Korrelation 1)</th></tr></thead>
            <tbody>
              <tr><td>Kreditlinie nach Kürzung um {fmtPct(p.stress_cut)}</td><td className="num">{fmtEur(d.credit_line_cut)}</td><td className="num">{fmtEur(d.credit_line_cut)}</td></tr>
              <tr><td>Schwankung der Linie (1σ p. a.)</td><td className="num">{fmtEur(r.spread)}</td><td className="num">{fmtEur(c.spread)}</td></tr>
              <tr><td>Stressverlust (z {d.z.toFixed(2)} · √({p.reaction_days}/252) · {p.stress_factor}×)</td><td className="num">−{fmtEur(r.stress_loss)}</td><td className="num">−{fmtEur(c.stress_loss)}</td></tr>
              <tr><td>Max. Kredit vor Margin Call</td><td className="num">{fmtEur(r.max_loan)}</td><td className="num">{fmtEur(c.max_loan)}</td></tr>
              <tr><td>Minus Sicherheitspuffer {fmtPct(p.buffer)}</td><td className="num">{fmtEur(r.safe_loan)}</td><td className="num">{fmtEur(c.safe_loan)}</td></tr>
              <tr><td>Persönliche Grenze {fmtPct(p.personal_cap)} des Depots</td><td className="num">{fmtEur(d.personal_cap)}</td><td className="num">{fmtEur(d.personal_cap)}</td></tr>
            </tbody>
            <tfoot><tr><td>Max. sicherer Kredit</td><td className="num">{fmtEur(r.max_safe_loan)}</td><td className="num">{fmtEur(c.max_safe_loan)}</td></tr></tfoot>
          </table>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-head">
          <h2>Sicherheiten bei Scalable</h2>
          {!isLive && <span className="pill warn">Änderungen gelten für alle Tage</span>}
        </div>
        <p className="small muted" style={{ marginTop: -6 }}>
          Beleihungswerte bitte aus der Kreditlinien-Ansicht der Scalable-App übernehmen – die Werte hier sind Vorgaben je Typ.
          Leeres Feld = Vorgabe. Volatilität ohne eigenen Wert aus der Kurshistorie (monatlich, EUR) oder Annahme je Typ.
        </p>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Position</th><th>Typ</th><th className="num">Wert</th><th className="num">Beleihungswert %</th>
              <th>Fremdwährung</th><th className="num">Volatilität %</th><th className="num">Beleihungsbetrag</th><th>Einbeziehen</th></tr></thead>
            <tbody>{d.positions.map((x: Json) => {
              const cfg = stored.positions?.[String(x.asset_id)] ?? {};
              return (
                <tr key={x.asset_id} className={x.include ? "" : "excluded"}>
                  <td>{x.name}{x.symbol && <div className="small muted">{x.symbol}</div>}</td>
                  <td><select value={x.type} onChange={(e) => savePos(x.asset_id, { type: e.target.value, lending_value: null })}>
                    {Object.entries(d.types).map(([k, t]: [string, Json]) => <option key={k} value={k}>{t.label}</option>)}
                  </select></td>
                  <td className="num">{fmtEur(x.value)}</td>
                  <td className="num"><Num pct value={cfg.lending_value ?? null} placeholder={String(Math.round(x.lending_value_default * 100))}
                    width={70} onCommit={(v) => savePos(x.asset_id, { lending_value: v })} />
                    {x.fx && <div className="small muted">effektiv {fmtPct(x.lending_value_eff)}</div>}</td>
                  <td><input type="checkbox" checked={x.fx} onChange={(e) => savePos(x.asset_id, { fx: e.target.checked })} /></td>
                  <td className="num"><Num pct value={cfg.vol ?? null} width={70} decimals={1}
                    placeholder={(x.vol * 100).toLocaleString("de-DE", { maximumFractionDigits: 1 })}
                    onCommit={(v) => savePos(x.asset_id, { vol: v })} />
                    <div className="small muted">{x.vol_source}{x.vol_source === "historisch" ? ` · ${x.hist_months} Mon.` : ""}</div></td>
                  <td className="num">{fmtEur(x.lending_amount)}</td>
                  <td><input type="checkbox" checked={x.include} onChange={(e) => savePos(x.asset_id, { include: e.target.checked })} /></td>
                </tr>);
            })}</tbody>
            <tfoot><tr><td colSpan={2}>Summe</td><td className="num">{fmtEur(d.value)}</td><td colSpan={3}></td><td className="num">{fmtEur(d.credit_line)}</td><td></td></tr></tfoot>
          </table>
        </div>
        {d.positions.length > 1 && <p className="small muted" style={{ marginBottom: 0 }}>
          Korrelation: {d.positions.slice(1).map((x: Json, i: number) => `${d.positions[0].name.split(" (")[0]} ↔ ${x.name.split(" (")[0]}: ${d.corr[0][i + 1].toLocaleString("de-DE")}`).join(" · ")}
          {" "}(aus gemeinsamer Historie, sonst Standardwert).
        </p>}
      </div>

      <div className="grid g2" style={{ marginBottom: 16 }}>
        <div className="card">
          <h2>Crashtest</h2>
          <p className="small muted" style={{ marginTop: -6 }}>Jede Position fällt im Verhältnis ihrer Volatilität zur Referenz ({fmtPct(p.ref_vol)}), danach werden die Beleihungswerte um {fmtPct(p.stress_cut)} gekürzt.</p>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Szenario</th><th className="num">Depot danach</th><th className="num">Linie danach</th><th className="num">Spielraum</th><th></th></tr></thead>
              <tbody>{d.crash.map((x: Json) => (
                <tr key={x.label}>
                  <td>{x.label}{x.historical && <div className="small muted">−{fmtPct(x.drop)} Linie, {fmtMonth(x.from)} – {fmtMonth(x.to)}</div>}</td>
                  <td className="num">{fmtEur(x.value)}</td>
                  <td className="num">{fmtEur(x.credit_line)}</td>
                  <td className={"num " + (x.headroom < 0 ? "neg" : "")}>{fmtEur(x.headroom)}</td>
                  <td>{d.loan > 0 ? <span className={"pill " + (x.margin_call ? "bad" : "ok")}>{x.margin_call ? "Margin Call" : "OK"}</span> : null}</td>
                </tr>))}</tbody>
            </table>
          </div>
          <p className="small muted" style={{ marginBottom: 0 }}>„Linie danach“ ist zugleich der größte Kredit, der das Szenario ohne Margin Call übersteht. Der historische Wert beruht auf Monatsdaten – innerhalb eines Monats kann es tiefer gehen.</p>
        </div>
        <div className="card">
          <h2>Lohnt sich der Kredit?</h2>
          <div className="table-wrap">
            <table><tbody>
              <tr><td>Kreditzins</td><td className="num">{fmtPct(d.interest.rate)}</td></tr>
              <tr><td>Nötige Rendite vor Steuer</td><td className="num">{fmtPct(d.interest.breakeven_return)}</td></tr>
              <tr><td>Erwartete Rendite der Sicherheiten</td><td className="num">{fmtPct(d.interest.expected_return)}</td></tr>
              <tr><td>Erwartete Rendite Aktien-ETFs</td><td className="num">{fmtPct(d.interest.equity_expected_return)}</td></tr>
            </tbody></table>
          </div>
          <p className="small muted" style={{ marginBottom: 0 }}>
            Zinsen für einen Kredit zum Investieren sind privat nicht absetzbar (§ 20 Abs. 9 EStG), Erträge werden versteuert (Faktor {d.interest.tax_factor.toLocaleString("de-DE")}).
            Erwartete Renditen wie auf der Seite Projektion. Ein Kredit erhöht auch das Risiko: Verluste treffen dein Eigenkapital gehebelt.
          </p>
        </div>
      </div>

      <div className="grid g2" style={{ marginBottom: 16 }}>
        <div className="card">
          <h2>Konfidenz × Reaktionszeit</h2>
          <p className="small muted" style={{ marginTop: -6 }}>Sicherer Kredit nach Puffer, ohne persönliche Grenze.</p>
          <SensTable t={d.sensitivity.confidence_days} rowLabel="Konfidenz" colLabel="Tage" current={[p.confidence, p.reaction_days]}
            rowFmt={(v) => fmtPct(v)} colFmt={(v) => `${v} T.`} />
        </div>
        <div className="card">
          <h2>Korrelation × Stressfaktor</h2>
          <p className="small muted" style={{ marginTop: -6 }}>Mit einheitlicher Korrelation für alle Paare.</p>
          <SensTable t={d.sensitivity.rho_stress} rowLabel="Korrelation" colLabel="Stress" current={[p.rho, p.stress_factor]}
            rowFmt={(v) => v.toLocaleString("de-DE")} colFmt={(v) => `${v.toLocaleString("de-DE")}×`} />
        </div>
      </div>

      <div className="grid g2" style={{ marginBottom: 16 }}>
        <div className="card">
          <div className="card-head"><h2>Verlauf</h2><Legend series={HIST} /></div>
          <TimeChart data={d.history} series={HIST} height={240} />
          <p className="small muted" style={{ marginBottom: 0 }}>Wöchentlich mit heutigen Beleihungswerten und Volatilitäten – nur Bestände und Kurse ändern sich.</p>
        </div>
        <div className="card">
          <h2>Annahmen</h2>
          <div className="table-wrap">
            <table><tbody>{PARAMS.map(([k, label, pct, hint]) => (
              <tr key={k}>
                <td>{label}<div className="small muted">{hint}</div></td>
                <td className="num"><Num value={p[k]} pct={pct} width={80} decimals={pct ? 2 : 1}
                  onCommit={(v) => save({ [k]: v })} /></td>
              </tr>))}</tbody></table>
          </div>
        </div>
      </div>

      <p className="small muted">
        Faustregel, keine Anlageberatung. Volatilität ist rückblickend, die Normalverteilung unterschätzt Crashs und Korrelationen steigen in Krisen.
        Scalables echte Margin-Call-Schwellen und Fristen sind nicht bekannt; Scalable kann Beleihungswerte ändern und die Kreditlinie kündigen.
        Kreditlinie laut Scalable bis 250.000 €, Depot mindestens 1.000 €.
      </p>
    </>
  );
}
