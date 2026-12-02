import {
  Area, CartesianGrid, ComposedChart, Line, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { fmtCompact, fmtDate, fmtEur, fmtPct, fmtSigned } from "../format";
import { locale, t } from "../i18n";

export interface Series {
  key: string;
  label: string;
  color: string;     // css var, e.g. var(--series-1)
  area?: boolean;
  dashed?: boolean;  // only for projections - never for grid/axes
  step?: boolean;    // step function (plan values change at discrete dates)
}

const ts = (iso: string) => new Date(iso + "T12:00:00").getTime();
const isoOf = (t: number) => new Date(t).toISOString().slice(0, 10);

function tickDate(t: number, spanDays: number) {
  const d = new Date(t);
  if (spanDays > 1100) return String(d.getFullYear());
  return d.toLocaleDateString(locale(), { month: "short", year: "2-digit" });
}

function ChartTooltip({ active, payload, label, series }: any) {  // eslint-disable-line @typescript-eslint/no-explicit-any
  if (!active || !payload?.length) return null;
  const row = payload[0].payload;
  return (
    <div className="tt">
      <div className="tt-date">{row.label ?? fmtDate(isoOf(label))}</div>
      {series.map((s: Series) => row[s.key] === undefined || row[s.key] === null ? null : (
        <div className="tt-row" key={s.key}>
          <span className="row" style={{ gap: 6 }}><i className="key" style={{ background: s.color }} />{s.label}</span>
          <strong>{fmtEur(row[s.key])}</strong>
        </div>
      ))}
      {row.note && <div className="small" style={{ opacity: .75, marginTop: 4 }}>{row.note}</div>}
    </div>
  );
}

export function Legend({ series }: { series: Series[] }) {
  if (series.length < 2) return null;
  return (
    <div className="legend">
      {series.map((s) => (
        <span key={s.key}><i style={{ background: s.color }} />{s.label}</span>
      ))}
    </div>
  );
}

/** Time series on a true time axis. One y-axis only. */
export function TimeChart({
  data, series, height = 280, gaps = [], marker, onPick, xKey = "date",
}: {
  data: Record<string, any>[];  // eslint-disable-line @typescript-eslint/no-explicit-any
  series: Series[];
  height?: number;
  gaps?: { from: string; to: string }[];
  marker?: string;
  onPick?: (iso: string) => void;
  xKey?: string;
}) {
  const rows = data.map((d) => ({ ...d, _t: typeof d[xKey] === "number" ? d[xKey] : ts(d[xKey]) }));
  if (!rows.length) return <div className="empty">{t("Keine Daten")}</div>;
  const t0 = rows[0]._t, t1 = rows[rows.length - 1]._t;
  const spanDays = (t1 - t0) / 86400000;
  // explicit ticks on month / year boundaries -> no duplicate labels
  const ticks: number[] = [];
  {
    const stepMonths = spanDays > 3650 ? 24 : spanDays > 1100 ? 12 : spanDays > 500 ? 3 : spanDays > 200 ? 2 : 1;
    const d = new Date(t0);
    d.setDate(1); d.setHours(12, 0, 0, 0);
    if (stepMonths >= 12) d.setMonth(0);
    while (d.getTime() <= t1) {
      if (d.getTime() >= t0) ticks.push(d.getTime());
      d.setMonth(d.getMonth() + stepMonths);
    }
  }
  return (
    <div style={{ width: "100%", height }}>
      <ResponsiveContainer>
        <ComposedChart
          data={rows} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}
          onClick={(e: any) => { if (onPick && e?.activeLabel) onPick(isoOf(e.activeLabel)); }}  // eslint-disable-line @typescript-eslint/no-explicit-any
          style={{ cursor: onPick ? "pointer" : "default" }}
        >
          <defs>
            {series.filter((s) => s.area).map((s) => (
              <linearGradient key={s.key} id={`g-${s.key}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={s.color} stopOpacity={0.18} />
                <stop offset="100%" stopColor={s.color} stopOpacity={0.01} />
              </linearGradient>
            ))}
          </defs>
          <CartesianGrid vertical={false} stroke="var(--grid)" />
          <XAxis
            dataKey="_t" type="number" scale="time" domain={[t0, t1]} ticks={ticks} tickFormatter={(t) => tickDate(t, spanDays)}
            stroke="var(--axis)" tick={{ fill: "var(--text-2)", fontSize: 12 }} tickLine={false} minTickGap={40}
          />
          <YAxis
            tickFormatter={(v) => fmtCompact(v)} width={56} stroke="transparent"
            tick={{ fill: "var(--text-2)", fontSize: 12 }} tickLine={false}
          />
          {gaps.filter((g) => ts(g.to) > t0 && ts(g.from) < t1).map((g) => (
            <ReferenceArea key={g.from} x1={Math.max(ts(g.from), t0)} x2={Math.min(ts(g.to), t1)} fill="var(--gap)" stroke="none" ifOverflow="hidden"
              label={{ value: t("keine Snapshots"), position: "insideTop", fill: "var(--text-3)", fontSize: 11 }} />
          ))}
          {marker && ts(marker) >= t0 && ts(marker) <= t1 && (
            <ReferenceLine x={ts(marker)} stroke="var(--accent)" strokeWidth={1.5} />
          )}
          <Tooltip content={<ChartTooltip series={series} />} cursor={{ stroke: "var(--axis)", strokeWidth: 1 }} />
          {series.map((s) => s.area ? (
            <Area key={s.key} dataKey={s.key} type="monotone" stroke={s.color} strokeWidth={2} fill={`url(#g-${s.key})`}
              dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--surface)" }} connectNulls={false} isAnimationActive={false} />
          ) : (
            <Line key={s.key} dataKey={s.key} type={s.step ? "stepAfter" : "monotone"} stroke={s.color} strokeWidth={2} dot={false}
              strokeDasharray={s.dashed ? "5 4" : undefined}
              activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--surface)" }} connectNulls isAnimationActive={false} />
          ))}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

function FanTooltip({ active, payload }: any) {  // eslint-disable-line @typescript-eslint/no-explicit-any
  if (!active || !payload?.length) return null;
  const r = payload[0].payload;
  return (
    <div className="tt">
      <div className="tt-date">{r.label}</div>
      {r.actual !== undefined && <div className="tt-row"><span>{t("Ist")}</span><strong>{fmtEur(r.actual)}</strong></div>}
      {r.p50 !== undefined && <>
        <div className="tt-row"><span className="row" style={{ gap: 6 }}><i className="key" style={{ background: "var(--series-1)" }} />{t("Median")}</span><strong>{fmtEur(r.p50)}</strong></div>
        <div className="tt-row"><span>{t("50 % zwischen")}</span><strong>{fmtCompact(r.p25)} – {fmtCompact(r.p75)}</strong></div>
        <div className="tt-row"><span>{t("80 % zwischen")}</span><strong>{fmtCompact(r.p10)} – {fmtCompact(r.p90)}</strong></div>
        {r.target !== undefined && <div className="tt-row"><span className="row" style={{ gap: 6 }}><i className="key" style={{ background: "var(--series-3)" }} />{t("FI-Ziel")}</span><strong>{fmtEur(r.target)}</strong></div>}
      </>}
    </div>
  );
}

/** Monte Carlo fan: P10-P90 and P25-P75 bands, median, FI target, history. One hue for the portfolio. */
export function FanChart({ rows, history, height = 340, markerYear, events = [], yMax }: {
  rows: Record<string, any>[]; history: { date: string; value: number }[]; height?: number; markerYear?: number;  // eslint-disable-line @typescript-eslint/no-explicit-any
  yMax?: number;
  events?: { date: string; name: string; amount: number }[];
}) {
  const data = [
    ...history.map((h) => ({ _t: ts(h.date), actual: h.value, label: fmtDate(h.date) })),
    ...rows.map((r, i) => ({
      _t: i === 0 ? Date.now() : ts(`${r.year}-12-31`), label: t("{year} · Alter {age}", { year: r.year, age: Math.floor(r.age) }),
      b80: [r.p10, r.p90], b50: [r.p25, r.p75], p10: r.p10, p25: r.p25, p50: r.p50, p75: r.p75, p90: r.p90, target: r.target,
      actual: i === 0 && history.length ? history[history.length - 1].value : undefined,
    })),
  ].sort((a, b) => a._t - b._t);
  if (!data.length) return <div className="empty">{t("Keine Daten")}</div>;
  const t0 = data[0]._t, t1 = data[data.length - 1]._t;
  const ticks: number[] = [];
  const step = (t1 - t0) / 3.156e10 > 40 ? 10 : 5;
  for (let y = new Date(t0).getFullYear() + 1; ts(`${y}-01-01`) <= t1; y += 1) if (y % step === 0) ticks.push(ts(`${y}-01-01`));
  return (
    <div style={{ width: "100%", height }}>
      <ResponsiveContainer>
        <ComposedChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--grid)" />
          <XAxis dataKey="_t" type="number" scale="time" domain={[t0, t1]} ticks={ticks}
            tickFormatter={(t) => String(new Date(t).getFullYear())} stroke="var(--axis)"
            tick={{ fill: "var(--text-2)", fontSize: 12 }} tickLine={false} />
          <YAxis tickFormatter={(v) => fmtCompact(v)} width={56} stroke="transparent" tick={{ fill: "var(--text-2)", fontSize: 12 }} tickLine={false}
            domain={yMax ? [0, yMax] : [0, "auto"]} allowDataOverflow={!!yMax} />
          {markerYear && <ReferenceLine x={ts(`${markerYear}-06-30`)} stroke="var(--axis)" strokeWidth={1}
            label={{ value: t("Rente"), position: "insideTopRight", fill: "var(--text-3)", fontSize: 11 }} />}
          {events.filter((e) => ts(e.date) >= t0 && ts(e.date) <= t1).map((e, i) => (
            <ReferenceLine key={e.name + e.date + i} x={ts(e.date)} stroke={e.amount >= 0 ? "var(--pos)" : "var(--neg)"} strokeWidth={1} strokeOpacity={0.6}
              label={{ value: e.name, position: "insideTopLeft", fill: "var(--text-2)", fontSize: 11, angle: -90, dx: 12, dy: 60 }} />
          ))}
          <Tooltip content={<FanTooltip />} cursor={{ stroke: "var(--axis)", strokeWidth: 1 }} />
          <Area dataKey="b80" stroke="none" fill="var(--series-1)" fillOpacity={0.14} isAnimationActive={false} activeDot={false} />
          <Area dataKey="b50" stroke="none" fill="var(--series-1)" fillOpacity={0.24} isAnimationActive={false} activeDot={false} />
          <Line dataKey="p50" stroke="var(--series-1)" strokeWidth={2} dot={false} isAnimationActive={false} />
          <Line dataKey="target" stroke="var(--series-3)" strokeWidth={2} dot={false} isAnimationActive={false} />
          <Line dataKey="actual" stroke="var(--text)" strokeWidth={2} dot={false} isAnimationActive={false} connectNulls />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Percentile bands over age (x = age). prefix "p" = wealth, "c" = consumption. One hue. */
export function AgeBandChart({ rows, prefix, height = 280, markers = [], refY, refLabel }: {
  rows: Record<string, any>[]; prefix: "p" | "c"; height?: number;  // eslint-disable-line @typescript-eslint/no-explicit-any
  markers?: { age: number; label: string; color?: string }[]; refY?: number; refLabel?: string;
}) {
  const data = rows.map((r) => ({
    age: r.age, b80: [r[prefix + "10"], r[prefix + "90"]], b50: [r[prefix + "25"], r[prefix + "75"]],
    lo: r[prefix + "10"], q1: r[prefix + "25"], mid: r[prefix + "50"], q3: r[prefix + "75"], hi: r[prefix + "90"], alive: r.p_alive,
  }));
  if (!data.length) return <div className="empty">{t("Keine Daten")}</div>;
  // the best paths explode late in life - cap the axis so the bad paths stay readable
  const yMax = Math.max(...data.map((r) => r.q3 ?? 0), refY ?? 0) * 1.35 || 1;
  return (
    <div style={{ width: "100%", height }}>
      <ResponsiveContainer>
        <ComposedChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--grid)" />
          <XAxis dataKey="age" type="number" domain={["dataMin", "dataMax"]} tickFormatter={(a) => String(Math.round(a))}
            stroke="var(--axis)" tick={{ fill: "var(--text-2)", fontSize: 12 }} tickLine={false} minTickGap={24} />
          <YAxis domain={[0, yMax]} allowDataOverflow tickFormatter={(v) => fmtCompact(v)} width={56} stroke="transparent" tick={{ fill: "var(--text-2)", fontSize: 12 }} tickLine={false} />
          {markers.map((m) => <ReferenceLine key={m.label + m.age} x={m.age} stroke={m.color ?? "var(--axis)"} strokeOpacity={0.7}
            label={{ value: m.label, position: "insideTopLeft", fill: "var(--text-2)", fontSize: 11, angle: -90, dx: 12, dy: 50 }} />)}
          {refY !== undefined && <ReferenceLine y={refY} stroke="var(--series-3)" strokeWidth={1.5}
            label={{ value: refLabel, position: "insideBottomRight", fill: "var(--text-2)", fontSize: 11 }} />}
          <Tooltip cursor={{ stroke: "var(--axis)", strokeWidth: 1 }} content={({ active, payload }) => {
            if (!active || !payload?.length) return null;
            const r = payload[0].payload;
            return (
              <div className="tt">
                <div className="tt-date">{t("Alter {age}", { age: Math.round(r.age) })}</div>
                <div className="tt-row"><span>{t("Median")}</span><strong>{fmtEur(r.mid)}</strong></div>
                <div className="tt-row"><span>{t("50 % zwischen")}</span><strong>{fmtCompact(r.q1)} – {fmtCompact(r.q3)}</strong></div>
                <div className="tt-row"><span>{t("80 % zwischen")}</span><strong>{fmtCompact(r.lo)} – {fmtCompact(r.hi)}</strong></div>
                <div className="tt-row"><span>{t("Geld reicht noch")}</span><strong>{fmtPct(Math.round(r.alive * 100) / 100)}</strong></div>
              </div>
            );
          }} />
          <Area dataKey="b80" stroke="none" fill="var(--series-1)" fillOpacity={0.14} isAnimationActive={false} activeDot={false} />
          <Area dataKey="b50" stroke="none" fill="var(--series-1)" fillOpacity={0.24} isAnimationActive={false} activeDot={false} />
          <Line dataKey="mid" stroke="var(--series-1)" strokeWidth={2} dot={false} isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Ranked horizontal bars, one colour (identity is the row label). */
export function RankedBars({ items, total }: { items: { label: string; value: number; sub?: string }[]; total?: number }) {
  const max = Math.max(...items.map((i) => Math.abs(i.value)), 1);
  const sum = total ?? items.reduce((a, b) => a + Math.max(b.value, 0), 0);
  return (
    <div className="bars">
      {items.map((i) => (
        <div className="bar-row" key={i.label} title={`${i.label}: ${fmtEur(i.value)} (${sum ? ((i.value / sum) * 100).toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : 0} %)`}>
          <span className="name">{i.label}</span>
          <div className="track"><div className="fill" style={{ width: `${(Math.abs(i.value) / max) * 100}%`, background: i.value < 0 ? "var(--neg)" : undefined }} /></div>
          <span className="num">{fmtEur(i.value)}<span className="muted small"> · {sum ? Math.round((i.value / sum) * 100) : 0}%</span></span>
        </div>
      ))}
    </div>
  );
}

/** Diverging bars around zero: blue = up, red = down (always with a signed label). */
export function DivergingBars({ items }: { items: { label: string; value: number; href?: string }[] }) {
  const max = Math.max(...items.map((i) => Math.abs(i.value)), 1);
  return (
    <div className="bars">
      {items.map((i) => {
        const w = (Math.abs(i.value) / max) * 50;
        return (
          <div className="bar-row" key={i.label} style={{ gridTemplateColumns: "minmax(110px, 200px) 1fr 100px" }}>
            <span className="name" title={i.label}>{i.label}</span>
            <div className="track" style={{ height: 10 }}>
              <div style={{ position: "absolute", left: "50%", top: -3, bottom: -3, width: 1, background: "var(--axis)" }} />
              <div className="fill" style={{
                position: "absolute", width: `${w}%`, left: i.value >= 0 ? "50%" : `${50 - w}%`,
                background: i.value >= 0 ? "var(--pos)" : "var(--neg)",
                borderRadius: i.value >= 0 ? "0 4px 4px 0" : "4px 0 0 4px",
              }} />
            </div>
            <span className={"num " + (i.value >= 0 ? "pos" : "neg")}>{fmtSigned(i.value)}</span>
          </div>
        );
      })}
    </div>
  );
}

export function Delta({ value, base }: { value: number; base?: number }) {
  const pct = base ? value / Math.abs(base) : null;
  return (
    <span className={value >= 0 ? "pos" : "neg"}>
      {value >= 0 ? "▲" : "▼"} {fmtSigned(value)}{pct !== null && ` (${(pct * 100).toLocaleString(locale(), { maximumFractionDigits: 1 })} %)`}
    </span>
  );
}
