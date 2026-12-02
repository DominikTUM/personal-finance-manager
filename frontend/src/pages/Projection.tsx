import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { get, Json, send } from "../api";
import { FanChart, Legend } from "../components/charts";
import LifeEvents from "../components/LifeEvents";
import PensionCard from "../components/PensionCard";
import { fmtEur, fmtPct } from "../format";

const pctIn = (v: number | null | undefined) => (v === null || v === undefined ? "" : String(+(v * 100).toFixed(2)).replace(".", ","));
const parsePct = (s: string) => Number(s.replace(",", ".")) / 100;

const ASSUMPTIONS: [string, string, "pct" | "num"][] = [
  ["inflation", "Inflation", "pct"], ["withdrawal_rate", "Entnahmerate (FI-Ziel)", "pct"], ["tax_factor", "Netto nach Steuer", "pct"],
  ["birth_year", "Geburtsjahr", "num"], ["horizon_age", "Horizont (Alter)", "num"], ["mc_prior_uncertainty", "Unsicherheit Renditeannahme", "pct"],
];

function SettingInput({ k, value, kind, onSave }: { k: string; value: number; kind: "pct" | "num"; onSave: (k: string, v: number) => void }) {
  const shown = kind === "pct" ? pctIn(value) : String(value ?? "").replace(".", ",");
  const [d, setD] = useState<string | null>(null);
  return (
    <input className="num-in" style={{ width: 100 }} value={d ?? shown} onChange={(e) => setD(e.target.value)}
      onBlur={() => {
        if (d === null) return;
        const v = kind === "pct" ? parsePct(d) : Number(d.replace(",", "."));
        if (Number.isFinite(v)) onSave(k, v);
        setD(null);
      }} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} />
  );
}

function corrColor(v: number) {
  // diverging: blue = positive, red = negative, neutral grey at 0
  const a = Math.min(Math.abs(v), 1) * 0.55;
  return v >= 0 ? `rgba(37,125,224,${a})` : `rgba(236,70,71,${a})`;
}

export default function Projection() {
  const qc = useQueryClient();
  const meta = useQuery<Json>({ queryKey: ["meta"], queryFn: () => get("/meta") });
  const stats = useQuery<Json>({ queryKey: ["market-stats"], queryFn: () => get("/market-stats") });
  const [scenario, setScenario] = useState<number | undefined>();
  const [includeFree, setIncludeFree] = useState(true);
  const [extra, setExtra] = useState(0);
  const [fullRange, setFullRange] = useState(true);
  const [stopAge, setStopAge] = useState<number | null>(null);
  const [weights, setWeights] = useState<number[] | null>(null);
  const settings = meta.data?.settings ?? {};

  const mc = useQuery<Json>({
    queryKey: ["mc", scenario, includeFree, extra, stopAge, weights],
    queryFn: () => get("/montecarlo", {
      scenario, include_free: includeFree, extra_monthly: extra, stop_age: stopAge ?? undefined,
      weights: weights ? weights.map((w) => w.toFixed(4)).join(",") : undefined,
    }),
    placeholderData: keepPreviousData,
  });
  const det = useQuery<Json>({ queryKey: ["projection", scenario], queryFn: () => get("/projection", { scenario }) });
  useEffect(() => { if (mc.data && stopAge === null) setStopAge(Math.round(mc.data.stop_age)); }, [mc.data, stopAge]);

  const invalidate = () => ["mc", "market-stats", "projection", "meta"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
  const saveSetting = useMutation({ mutationFn: ({ k, v }: { k: string; v: Json }) => send("PUT", `/settings/${k}`, { value: v }), onSuccess: invalidate });
  const refresh = useMutation({ mutationFn: () => send("POST", "/market-stats/refresh"), onSuccess: invalidate });

  const d = mc.data;
  const classes: Json[] = stats.data?.classes ?? [];
  const curW: number[] = stats.data?.weights ?? [];
  const w = weights ?? curW;
  const overrides: Record<string, Json> = settings.mc_overrides ?? {};
  const setOverride = (key: string, field: "mu" | "sigma", v: number | null) => {
    const o = { ...overrides, [key]: { ...(overrides[key] ?? {}), [field]: v } };
    if (o[key].mu == null && o[key].sigma == null) delete o[key];
    saveSetting.mutate({ k: "mc_overrides", v: o });
  };
  const wSum = w.reduce((a, b) => a + b, 0) || 1;
  const history = (det.data?.history ?? []).map((h: Json) => ({ date: h.date, value: h.net_worth }));
  const probRows = (d?.rows ?? []).filter((r: Json) => r.year % 1 === 0).map((r: Json) => ({ year: r.year, p_fi: r.p_fi * 100, p_alive: r.p_alive * 100 }));
  const stopYear = d ? d.rows.find((r: Json) => r.age >= d.stop_age)?.year : undefined;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Projektion · Monte Carlo</h1>
          <p>{d?.paths?.toLocaleString("de-DE") ?? "…"} simulierte Verläufe auf Basis deines Depots – alle Beträge in heutiger Kaufkraft.</p>
        </div>
        <div className="row">
          <select value={scenario ?? ""} onChange={(e) => setScenario(e.target.value ? Number(e.target.value) : undefined)} aria-label="Szenario">
            <option value="">Standard-Szenario</option>
            {(meta.data?.scenarios ?? []).map((s: Json) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <FireConsumption scenarioId={scenario ?? d?.scenario?.id} value={d?.scenario ? (meta.data?.scenarios ?? []).find((x: Json) => x.id === d.scenario.id)?.fire_consumption : undefined}
            effective={d?.consumption} planValue={d?.plan_consumption} />
          <label className="check"><input type="checkbox" checked={includeFree} onChange={(e) => setIncludeFree(e.target.checked)} /> Free Cashflow anlegen</label>
          <label className="check">+<input className="num-in" style={{ width: 80 }} value={extra} onChange={(e) => setExtra(Number(e.target.value) || 0)} /> €/Monat</label>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="row" style={{ gap: 18 }}>
          <label className="field" style={{ flex: 1, minWidth: 260 }}>
            Sparen bis / Entnahme ab Alter <strong style={{ color: "var(--text)" }}>{stopAge ?? "…"}</strong>
            <input type="range" min={35} max={70} step={1} value={stopAge ?? 67} onChange={(e) => setStopAge(Number(e.target.value))} style={{ accentColor: "var(--accent)" }} />
          </label>
          <span className="small muted" style={{ maxWidth: 420 }}>
            Bis zu diesem Alter wird {fmtEur(d?.monthly_saving)} / Monat investiert (wächst mit der Inflation). Danach werden {fmtEur(d?.consumption)} Konsum
            entnommen, abzüglich Renten (gesetzlich ab {String(d?.pension_age ?? "").replace(".", ",")}, bAV ab {Math.round(d?.pension?.bav_start_age ?? 60)}).
            Die bAV-Beiträge ({fmtEur(d?.pension?.bav_contribution)}) und das Altersvorsorgedepot ({fmtEur(d?.avd_contribution)} ab {d?.pension?.avd_start_year})
            fließen nicht ins Depot.
          </span>
        </div>
      </div>

      <div className="grid g4" style={{ marginBottom: 16 }}>
        <div className="card stat"><div className="label">Geld reicht bis {settings.horizon_age ?? 95}</div>
          <div className={"value " + (d && d.success_rate < 0.8 ? "neg" : "")}>{fmtPct(d?.success_rate)}</div>
          <div className="sub">der simulierten Verläufe</div></div>
        <div className="card stat"><div className="label">Finanziell unabhängig (Median)</div>
          <div className="value">{d?.fi_year.p50 ?? "—"}</div>
          <div className="sub">{d?.fi_year.p25 ? `50 %: ${d.fi_year.p25}–${d.fi_year.p75}` : "im Horizont nicht erreicht"}{d?.fi_age_median ? ` · Alter ${d.fi_age_median}` : ""}</div></div>
        <div className="card stat"><div className="label">Vermögen mit {d ? Math.round(d.stop_age) : "…"}</div>
          <div className="value">{fmtEur(d?.at_stop.p50)}</div>
          <div className="sub">80 %: {fmtEur(d?.at_stop.p10)} – {fmtEur(d?.at_stop.p90)}</div></div>
        <div className="card stat"><div className="label">Portfolio-Erwartung</div>
          <div className="value">{fmtPct(d?.portfolio_mu)}</div>
          <div className="sub">Volatilität {fmtPct(d?.portfolio_sigma)} p.a. (nominal)</div></div>
      </div>

      <div className="card" style={{ marginBottom: 16, opacity: mc.isFetching ? 0.7 : 1 }}>
        <div className="card-head">
          <h2>Vermögensverlauf</h2>
          <div className="legend">
            <span><i style={{ background: "var(--text)" }} />Ist</span>
            <span><i style={{ background: "var(--series-1)" }} />Median</span>
            <span><i style={{ background: "var(--series-1)", opacity: .35, height: 8 }} />50 % / 80 % der Verläufe</span>
            <span><i style={{ background: "var(--series-3)" }} />FI-Ziel</span>
          </div>
        </div>
        <div className="row" style={{ gap: 6, marginBottom: 6 }}>
          <button className={fullRange ? "small" : "ghost small"} onClick={() => setFullRange(true)}>Bis {settings.horizon_age ?? 95}</button>
          <button className={!fullRange ? "small" : "ghost small"} onClick={() => setFullRange(false)}>Bis FIRE + 10</button>
        </div>
        {(() => {
          const rows = (d?.rows ?? []).filter((r: Json) => fullRange || r.age <= (d?.stop_age ?? 67) + 10);
          // the optimistic 90 % tail explodes over decades - cap the axis so the median stays readable
          const yMax = rows.length ? Math.max(...rows.map((r: Json) => r.p75)) * 1.35 : undefined;
          return <FanChart rows={rows} history={history} markerYear={stopYear} events={d?.events ?? []} yMax={yMax} />;
        })()}
        <p className="small muted" style={{ marginBottom: 0 }}>
          FI-Ziel = Konsum × 12 ÷ Entnahmerate ÷ Netto-Faktor = {fmtEur(d?.target_real)}. Startwert {fmtEur(d?.start_value)} investiertes Vermögen (ohne Fahrzeuge, Sachwerte, Kaution).
        </p>
      </div>

      {d?.event_shortfall > 0.005 && (
        <div className="notice" style={{ marginBottom: 16 }}>
          In {fmtPct(d.event_shortfall)} der Verläufe reicht das Depot für eine geplante Ausgabe nicht – dort wäre z. B. ein Kredit nötig.
        </div>
      )}
      <div className="grid g2" style={{ marginBottom: 16 }}>
        <PensionCard info={d?.pension} fireAge={d?.stop_age} />
        <LifeEvents compact />
      </div>

      <div className="grid g2" style={{ marginBottom: 16 }}>
        <div className="card">
          <div className="card-head"><h2>Wahrscheinlichkeiten</h2>
            <Legend series={[{ key: "a", label: "FI-Ziel erreicht", color: "var(--series-3)" }, { key: "b", label: "Geld reicht noch", color: "var(--series-1)" }]} /></div>
          <div style={{ height: 230 }}>
            <ResponsiveContainer>
              <LineChart data={probRows} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                <CartesianGrid vertical={false} stroke="var(--grid)" />
                <XAxis dataKey="year" stroke="var(--axis)" tick={{ fill: "var(--text-2)", fontSize: 12 }} tickLine={false} minTickGap={30} />
                <YAxis domain={[0, 100]} tickFormatter={(v) => `${v} %`} width={48} stroke="transparent" tick={{ fill: "var(--text-2)", fontSize: 12 }} />
                <Tooltip content={({ active, payload }) => active && payload?.length ? (
                  <div className="tt"><div className="tt-date">{payload[0].payload.year}</div>
                    <div className="tt-row"><span>FI erreicht</span><strong>{payload[0].payload.p_fi.toFixed(0)} %</strong></div>
                    <div className="tt-row"><span>Geld reicht</span><strong>{payload[0].payload.p_alive.toFixed(0)} %</strong></div></div>) : null} />
                <Line dataKey="p_fi" stroke="var(--series-3)" strokeWidth={2} dot={false} isAnimationActive={false} />
                <Line dataKey="p_alive" stroke="var(--series-1)" strokeWidth={2} dot={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div className="card">
          <h2>Annahmen</h2>
          <div className="row" style={{ rowGap: 12 }}>
            {ASSUMPTIONS.map(([k, label, kind]) => (
              <label className="field" key={k}>{label}<SettingInput k={k} value={settings[k]} kind={kind} onSave={(kk, v) => saveSetting.mutate({ k: kk, v })} /></label>
            ))}
          </div>
          <p className="small muted" style={{ marginBottom: 0 }}>Rentenannahmen in der Karte „Rente bei FIRE“. Alle Änderungen landen im Audit-Log.</p>
        </div>
      </div>

      <div className="card table-wrap" style={{ marginBottom: 16 }}>
        <div className="card-head">
          <div>
            <h2 style={{ marginBottom: 2 }}>Anlageklassen</h2>
            <span className="small muted">Monatliche Total-Returns in EUR {stats.data?.window && `(${stats.data.window[0].slice(0, 4)}–${stats.data.window[1].slice(0, 4)})`},
              gewichtet nach deinen Positionen. Erwartete Rendite = Mischung aus Historie und Langfrist-Annahme, je nach statistischer Aussagekraft.</span>
          </div>
          <div className="row">
            {weights && <button onClick={() => setWeights(null)}>Aktuelle Aufteilung</button>}
            <button className="ghost" onClick={() => refresh.mutate()} disabled={refresh.isPending}>{refresh.isPending ? "Lade…" : "Kurshistorie neu laden"}</button>
          </div>
        </div>
        <table>
          <thead><tr>
            <th>Klasse</th><th className="num">Wert</th><th className="num">Ist-Anteil</th><th className="num">Ziel-Anteil</th>
            <th className="num">Historie μ</th><th className="num">Langfrist μ</th><th className="num">Gewicht Hist.</th>
            <th className="num">μ verwendet</th><th className="num">σ verwendet</th><th className="num">Daten</th>
          </tr></thead>
          <tbody>
            {classes.map((c, i) => (
              <tr key={c.key}>
                <td title={c.positions.map((p: Json) => `${p[0]}: ${fmtEur(p[1])}`).join("\n")}>{c.label} <span className="muted small">({c.positions.length})</span></td>
                <td className="num">{fmtEur(c.value)}</td>
                <td className="num muted">{fmtPct(curW[i])}</td>
                <td className="num">
                  {c.key === "pension" ? <span className="small muted">als Rente</span> : <SettingInput k={c.key} value={Math.round(w[i] * 1000) / 1000} kind="pct"
                    onSave={(_, v) => { const n = [...w]; n[i] = Math.max(v, 0); setWeights(n); }} />}
                </td>
                <td className="num muted">{c.hist_mu !== null ? fmtPct(c.hist_mu) : "—"}</td>
                <td className="num muted">{fmtPct(c.prior_mu)}</td>
                <td className="num muted">{c.months >= 36 ? fmtPct(c.hist_weight) : "—"}</td>
                <td className="num"><SettingInput k={c.key} value={c.mu} kind="pct" onSave={(_, v) => setOverride(c.key, "mu", v)} /></td>
                <td className="num"><SettingInput k={c.key} value={c.sigma} kind="pct" onSave={(_, v) => setOverride(c.key, "sigma", v)} /></td>
                <td className="num small muted">{c.months ? `${Math.round(c.months / 12)} J · ${Math.round(c.coverage * 100)} %` : "Annahme"}
                  {c.overridden && <> · <button className="ghost small" onClick={() => { setOverride(c.key, "mu", null); setOverride(c.key, "sigma", null); }}>zurücksetzen</button></>}</td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr><td>Summe</td><td className="num">{fmtEur(stats.data?.invested)}</td><td className="num">100 %</td>
            <td className={"num " + (Math.abs(wSum - 1) > 0.001 ? "neg" : "")}>{fmtPct(wSum)}{Math.abs(wSum - 1) > 0.001 && <div className="small">wird auf 100 % skaliert</div>}</td>
            <td colSpan={6} /></tr></tfoot>
        </table>
        <p className="small muted" style={{ marginBottom: 0 }}>
          Ziel-Anteile verändern nur die Simulation (Sparrate und jährliches Rebalancing) – ideal, um z. B. mehr ETF oder weniger Krypto durchzuspielen.
          „Daten“: Jahre Historie · Anteil der Klasse mit Kursdaten. Klassen ohne Marktdaten nutzen die Annahme. Achtung: Die Historie deiner heutigen Einzelwerte ist durch Gewinner verzerrt – daher das geringe Gewicht.
        </p>
      </div>

      <div className="grid g2">
        <div className="card table-wrap">
          <h2>Korrelationen</h2>
          <table style={{ width: "auto" }}>
            <thead><tr><th />{classes.map((c) => <th key={c.key} className="num" style={{ fontSize: 11 }}>{c.label.slice(0, 8)}</th>)}</tr></thead>
            <tbody>
              {(stats.data?.corr ?? []).map((row: number[], i: number) => (
                <tr key={i}><td className="small">{classes[i]?.label}</td>
                  {row.map((v, j) => <td key={j} className="num small" style={{ background: i === j ? "var(--surface-2)" : corrColor(v) }} title={`${classes[i]?.label} / ${classes[j]?.label}: ${v.toFixed(2)}`}>{v.toFixed(2)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="small muted" style={{ marginBottom: 0 }}>Blau = laufen gemeinsam, Rot = gegenläufig. bAV und Cash ohne Marktdaten (0).</p>
        </div>
        <div className="card">
          <h2>Freiheitsstufen heute</h2>
          <p className="small muted" style={{ marginTop: -6 }}>Passives Einkommen: {fmtEur(det.data?.passive_income)} / Monat (Entnahmerate × Vermögen, nach Steuer)</p>
          {(det.data?.levels ?? []).map((l: Json) => (
            <div key={l.label} style={{ marginBottom: 12 }}>
              <div className="row" style={{ justifyContent: "space-between" }}>
                <span>{l.label} <span className="muted small">({fmtEur(l.need)} / Monat)</span></span>
                <strong>{fmtPct(l.coverage)}</strong>
              </div>
              <div className="progress"><div style={{ width: `${Math.min((l.coverage ?? 0) * 100, 100)}%` }} /></div>
              <div className="small muted">benötigtes Vermögen {fmtEur(l.capital_needed)}</div>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

/** Consumption after FIRE for the selected scenario (empty = same as the budget plan / parent scenario). */
function FireConsumption({ scenarioId, value, effective, planValue }: { scenarioId?: number; value?: number | null; effective?: number; planValue?: number }) {
  const qc = useQueryClient();
  const [d, setD] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (v: number | null) => send("PATCH", `/scenarios/${scenarioId}`, { fire_consumption: v }),
    onSuccess: () => ["meta", "mc", "projection", "withdrawal", "withdrawal-base"].forEach((k) => qc.invalidateQueries({ queryKey: [k] })),
  });
  if (!scenarioId) return null;
  const shown = value === null || value === undefined ? "" : String(Math.round(Number(value)));
  return (
    <label className="check" title={`Plan-Konsum heute: ${fmtEur(planValue)}`}>Konsum nach FIRE
      <input className="num-in" style={{ width: 80 }} placeholder={effective !== undefined ? String(Math.round(effective)) : ""} value={d ?? shown}
        onChange={(e) => setD(e.target.value)}
        onBlur={() => {
          if (d === null) return;
          const t = d.trim().replace(/\./g, "").replace(",", ".");
          save.mutate(t === "" ? null : Number(t));
          setD(null);
        }} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} /> €
    </label>
  );
}
