import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { get, Json, Summary } from "../api";
import { Delta, RankedBars, TimeChart } from "../components/charts";
import { addDays, CATEGORY_LABELS, fmtDate, fmtDateTime, fmtEur, fmtPct } from "../format";
import { useTT, useTTParams } from "../timetravel";

const RANGES: [string, number | null][] = [["6M", 182], ["1J", 365], ["3J", 1095], ["Max", null]];
const LIQ_ORDER = ["Ultra", "Hoch", "Mittel", "Schwach", "—"];

export default function Dashboard() {
  const { asOf, setAsOf, knownAt } = useTT();
  const p = useTTParams();
  const [range, setRange] = useState<number | null>(365);
  const summary = useQuery<Summary>({ queryKey: ["summary", p], queryFn: () => get("/summary", p) });
  const end = asOf;
  const start = range ? addDays(end, -range) : undefined;
  const series = useQuery<Json>({
    queryKey: ["series", start, end, knownAt],
    queryFn: () => get("/series", { start, end, known_at: knownAt ?? undefined, step: range && range <= 400 ? 1 : 2 }),
  });
  const plan = useQuery<Json>({ queryKey: ["plan", undefined, p], queryFn: () => get("/plan", p) });
  const changes = useQuery<Json>({ queryKey: ["changes"], queryFn: () => get("/changes", { limit: 300 }) });

  const chartData = useMemo(() => {
    const pts: Json[] = series.data?.points ?? [];
    const gaps: Json[] = series.data?.gaps ?? [];
    // inside a data gap the line is broken instead of inventing values
    return pts.map((pt) => {
      const inGap = gaps.some((g) => pt.date > g.from && pt.date < g.to);
      return { date: pt.date, net_worth: inGap ? null : pt.net_worth };
    });
  }, [series.data]);

  const s = summary.data;
  const cats = s ? Object.entries(s.by_category).filter(([k]) => k !== "liability")
    .map(([k, v]) => ({ label: CATEGORY_LABELS[k] ?? k, value: v })).sort((a, b) => b.value - a.value) : [];
  const liq = s ? LIQ_ORDER.filter((k) => s.by_liquidity[k]).map((k) => ({ label: k === "—" ? "ohne Angabe" : k, value: s.by_liquidity[k] })) : [];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Übersicht</h1>
          <p>Vermögen am {fmtDate(asOf)}{knownAt && <> · Wissensstand {fmtDate(knownAt)}</>}</p>
        </div>
        <Link to="/checkin"><button className="primary">Werte aktualisieren</button></Link>
      </div>

      {s && s.days_since_snapshot !== null && s.days_since_snapshot > 45 && (
        <div className="notice" style={{ marginBottom: 16 }}>
          Letzter Snapshot am {fmtDate(s.last_snapshot)} ({s.days_since_snapshot} Tage vorher). Kontostände sind
          fortgeschrieben; Wertpapiere sind mit Marktkursen bewertet, sofern verfügbar.
        </div>
      )}

      <div className="grid g4" style={{ marginBottom: 16 }}>
        <div className="card stat hero span2">
          <div className="label">Net Worth</div>
          <div className="value">{fmtEur(s?.net_worth)}</div>
          <div className="sub">
            {s?.compare?.["30d"] && <span>30 T: <Delta value={s.net_worth - s.compare["30d"].net_worth} base={s.compare["30d"].net_worth} /></span>}
            {s?.compare?.ytd && <span>YTD: <Delta value={s.net_worth - s.compare.ytd.net_worth} base={s.compare.ytd.net_worth} /></span>}
            {s?.compare?.["1y"] && <span>1 J: <Delta value={s.net_worth - s.compare["1y"].net_worth} base={s.compare["1y"].net_worth} /></span>}
          </div>
        </div>
        <div className="card stat">
          <div className="label">Vermögen / Schulden</div>
          <div className="value">{fmtEur(s?.assets)}</div>
          <div className="sub"><span className="neg">{fmtEur(s?.liabilities)}</span> Schulden</div>
        </div>
        <div className="card stat">
          <div className="label">Sparquote (Plan)</div>
          <div className="value">{fmtPct(plan.data?.savings_rate)}</div>
          <div className="sub">{fmtEur(plan.data?.saving)} / Monat · Free Cashflow {fmtEur(plan.data?.free_cashflow)}</div>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-head">
          <h2>Net Worth Verlauf</h2>
          <div className="row">
            <span className="small muted">Klick in den Verlauf = Zeitreise zu diesem Tag</span>
            <div className="seg">
              {RANGES.map(([l, d]) => <button key={l} className={range === d ? "on" : ""} onClick={() => setRange(d)}>{l}</button>)}
            </div>
          </div>
        </div>
        <TimeChart
          data={chartData} series={[{ key: "net_worth", label: "Net Worth", color: "var(--series-1)", area: true }]}
          gaps={series.data?.gaps ?? []} marker={asOf} onPick={setAsOf} height={300}
        />
      </div>

      <div className="grid g3">
        <div className="card">
          <h2>Aufteilung</h2>
          <RankedBars items={cats} />
        </div>
        <div className="card">
          <h2>Liquidität</h2>
          <RankedBars items={liq} />
          {s && s.excluded !== 0 && <p className="small muted" style={{ marginBottom: 0 }}>Nicht im Net Worth: {fmtEur(s.excluded)} (Punkte, Überstunden, …)</p>}
        </div>
        <div className="card">
          <div className="card-head"><h2>Letzte Änderungen</h2><Link to="/aenderungen" className="small">Alle</Link></div>
          {(changes.data?.batches ?? []).filter((b: Json) => !b.valid_date || b.valid_date <= asOf).slice(0, 6).map((b: Json) => (
            <div key={b.id} style={{ padding: "6px 0", borderBottom: "1px solid var(--border)" }}>
              <div style={{ fontWeight: 500 }}>{b.label}</div>
              <div className="small muted">{fmtDateTime(b.recorded_at)} · {b.n_observations || b.n_plan} Einträge</div>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
