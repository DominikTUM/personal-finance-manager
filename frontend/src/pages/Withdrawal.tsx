import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { get, Json } from "../api";
import { AgeBandChart } from "../components/charts";
import LifeEvents from "../components/LifeEvents";
import PensionCard from "../components/PensionCard";
import { fmtCompact, fmtEur, fmtPct, parseNum } from "../format";
import { getLang, locale, t, tData } from "../i18n";

type Mode = "p50" | "p25" | "now" | "custom";
const STRATEGIES: [string, string, string][] = [
  ["fixed", "Fester Betrag", "Jedes Jahr dieselbe Kaufkraft – planbar, aber das Geld kann ausgehen (klassische 4 %-Regel)."],
  ["guardrails", "Leitplanken", "Start wie „fester Betrag“. Steigt die Entnahmequote über 120 % der Startquote, sinkt der Konsum um 10 %; fällt sie unter 80 %, steigt er um 10 %. Untergrenze: deine Fixkosten."],
  ["percent", "Fester Prozentsatz", "Jedes Jahr derselbe Anteil des aktuellen Depots – das Geld geht nie aus, dafür schwankt der Konsum mit dem Markt."],
];

function niceTicks(max: number) {
  const step = max > 12000 ? 2000 : max > 6000 ? 1000 : 500;
  const out = [];
  for (let v = 0; v <= max; v += step) out.push(v);
  return out;
}

// the field shows grouped integers: strip the grouping separator of the current language, then parse
const parse = (s: string) => parseNum(getLang() === "de" ? s.replace(/\./g, "") : s.replace(/,/g, ""));

function NumInput({ value, onCommit, width = 120 }: { value: number; onCommit: (v: number) => void; width?: number }) {
  const [d, setD] = useState<string | null>(null);
  return (
    <input className="num-in" style={{ width }} value={d ?? Math.round(value).toLocaleString(locale())}
      onChange={(e) => setD(e.target.value)}
      onBlur={() => { if (d !== null) { const v = parse(d); if (Number.isFinite(v)) onCommit(v); setD(null); } }}
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} />
  );
}

export default function Withdrawal() {
  const meta = useQuery<Json>({ queryKey: ["meta"], queryFn: () => get("/meta") });
  const [scenario, setScenario] = useState<number | undefined>();
  const base = useQuery<Json>({ queryKey: ["withdrawal-base", scenario], queryFn: () => get("/withdrawal", { scenario }), placeholderData: keepPreviousData });
  const [startAge, setStartAge] = useState<number | null>(null);
  const [mode, setMode] = useState<Mode>("p50");
  const [custom, setCustom] = useState<number>(1_000_000);
  const [consumption, setConsumption] = useState<number | null>(null);
  const [strategy, setStrategy] = useState("fixed");
  const [useEvents, setUseEvents] = useState(true);
  const settings = meta.data?.settings ?? {};
  const ageNow = base.data ? Math.ceil(base.data.age_now) : 30;

  // accumulation until the start age -> distribution of the starting capital
  const acc = useQuery<Json>({
    queryKey: ["mc", "acc", startAge, useEvents, scenario],
    queryFn: () => get("/montecarlo", { stop_age: startAge, use_events: useEvents, scenario }),
    enabled: startAge !== null, placeholderData: keepPreviousData,
  });
  useEffect(() => {
    if (base.data && consumption === null) setConsumption(Math.round(base.data.plan.fire_consumption));
  }, [base.data, consumption]);
  const switchScenario = (sid: number | undefined) => {
    setScenario(sid);
    get("/withdrawal", { scenario: sid }).then((b: Json) => setConsumption(Math.round(b.plan.fire_consumption)));
  };
  useEffect(() => {
    if (startAge === null && acc.data === undefined && base.data) {
      // default: FI median age from the projection, otherwise 50
      get("/montecarlo").then((m: Json) => setStartAge(Math.max(ageNow, Math.min(m.fi_age_median ?? 50, 70))));
    }
  }, [startAge, acc.data, base.data, ageNow]);

  const accAtStart = acc.data?.at_stop;
  const startValue = mode === "now" ? base.data?.invested_now : mode === "custom" ? custom : mode === "p25" ? accAtStart?.p25 : accAtStart?.p50;
  const effectiveStart = mode === "now" ? ageNow : startAge;

  const wd = useQuery<Json>({
    queryKey: ["withdrawal", effectiveStart, startValue, consumption, strategy, useEvents, scenario],
    queryFn: () => get("/withdrawal", { start_age: effectiveStart, start_value: startValue, consumption, strategy, use_events: useEvents, scenario }),
    enabled: effectiveStart !== null && startValue !== undefined && consumption !== null,
    placeholderData: keepPreviousData,
  });
  const d = wd.data;
  const plan = base.data?.plan;
  const markers = d ? [
    ...(d.pension.bav_start_age > d.start_age && d.pension.bav_monthly_at_payout ? [{ age: d.pension.bav_start_age, label: t("bAV +{n} €", { n: Math.round(d.pension.bav_monthly_at_payout) }) }] : []),
    ...((d.pension.avd ?? []).filter((p: any) => p.monthly_net && p.key === "me" && p.payout_age > d.start_age)
      .map((p: any) => ({ age: p.payout_age, label: t("AVD +{n} €", { n: Math.round((d.pension.avd as any[]).reduce((s, q) => s + (q.monthly_net?.p50 ?? 0), 0)) }) }))),
    ...(d.pension.statutory_age > d.start_age ?[{ age: d.pension.statutory_age, label: t("Rente +{n} €", { n: Math.round(d.pension.statutory_monthly) }) }] : []),
    ...(d.events ?? []).map((e: Json) => ({
      age: Math.round((Number(e.date.slice(0, 4)) + (Number(e.date.slice(5, 7)) - 1) / 12 - d.birth_year) * 10) / 10,
      label: e.name, color: e.amount >= 0 ? "var(--pos)" : "var(--neg)",
    })),
  ] : [];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t("Entnahme")}</h1>
          <p>{t("Wenn ich in FIRE gehe: Wie viel kann ich ausgeben – und wie lange reicht es?")} {d && <>{t("{paths} Verläufe bis {age}, heutige Kaufkraft.", { paths: d.paths.toLocaleString(locale()), age: settings.horizon_age ?? 95 })}</>}</p>
        </div>
        <div className="row">
          <select value={scenario ?? ""} onChange={(e) => switchScenario(e.target.value ? Number(e.target.value) : undefined)} aria-label={t("Szenario")}>
            <option value="">{t("Standard-Szenario")}</option>
            {(meta.data?.scenarios ?? []).map((s: Json) => <option key={s.id} value={s.id}>{tData(s.name)}</option>)}
          </select>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="grid g2" style={{ gap: 20 }}>
          <div>
            <label className="field">{t("FIRE ab Alter")} <strong style={{ color: "var(--text)", fontSize: 15 }}>{mode === "now" ? t("{age} (heute)", { age: ageNow }) : startAge ?? "…"}</strong>
              <input type="range" min={ageNow} max={70} value={startAge ?? 50} disabled={mode === "now"}
                onChange={(e) => setStartAge(Number(e.target.value))} style={{ accentColor: "var(--accent)" }} />
            </label>
            <div className="field" style={{ marginTop: 12 }}>{t("Startkapital")}
              <div className="row">
                <div className="seg">
                  {([["p50", "Projektion"], ["p25", "vorsichtig"], ["now", "heute"], ["custom", "eigener Wert"]] as [Mode, string][]).map(([m, l]) =>
                    <button key={m} className={mode === m ? "on" : ""} onClick={() => setMode(m)}>{t(l)}</button>)}
                </div>
                {mode === "custom" ? <NumInput value={custom} onCommit={setCustom} /> : <strong style={{ color: "var(--text)" }}>{fmtEur(startValue)}</strong>}
              </div>
              <span className="small muted">
                {mode === "p50" && t("Median der Monte-Carlo-Projektion bis zum Startalter (inkl. Sparrate und Ereignissen).")}
                {mode === "p25" && t("Nur jeder 4. Verlauf hat weniger – konservative Planung.")}
                {mode === "now" && t("Investiertes Vermögen heute.")}
              </span>
            </div>
          </div>
          <div>
            <div className="field">{t("Konsum netto / Monat")}
              <div className="row">
                {consumption !== null && <NumInput value={consumption} onCommit={setConsumption} />}
                {plan && <>
                  <button className="ghost small" onClick={() => setConsumption(Math.round(plan.fixed))}>{t("Fixkosten {amount}", { amount: fmtEur(plan.fixed) })}</button>
                  <button className="ghost small" onClick={() => setConsumption(Math.round(plan.consumption))}>{t("Plan {amount}", { amount: fmtEur(plan.consumption) })}</button>
                  {plan.fire_consumption_from && <button className="ghost small" onClick={() => setConsumption(Math.round(plan.fire_consumption))}>{t("Szenario {amount}", { amount: fmtEur(plan.fire_consumption) })}</button>}
                  <button className="ghost small" onClick={() => setConsumption(Math.round(plan.income))}>{t("Netto-Einkommen {amount}", { amount: fmtEur(plan.income) })}</button>
                </>}
              </div>
            </div>
            <div className="row" style={{ marginTop: 12 }}>
              <label className="check" style={{ marginTop: 16 }}><input type="checkbox" checked={useEvents} onChange={(e) => setUseEvents(e.target.checked)} /> {t("Lebensereignisse einrechnen")}</label>
            </div>
          </div>
        </div>
        <div style={{ marginTop: 16 }}>
          <div className="seg">{STRATEGIES.map(([k, l]) => <button key={k} className={strategy === k ? "on" : ""} onClick={() => setStrategy(k)}>{t(l)}</button>)}</div>
          <p className="small muted" style={{ margin: "6px 0 0" }}>{t(STRATEGIES.find((s) => s[0] === strategy)?.[2] ?? "")}</p>
        </div>
      </div>

      <div className="grid g4" style={{ marginBottom: 16, opacity: wd.isFetching ? 0.7 : 1 }}>
        <div className="card stat"><div className="label">{t("Geld reicht bis {age}", { age: settings.horizon_age ?? 95 })}</div>
          <div className={"value " + (d && d.success_rate < 0.85 ? "neg" : "")}>{fmtPct(d?.success_rate)}</div>
          <div className="sub">{d?.depletion_age ? t("sonst leer mit ~{median} (früh: {early})", { median: Math.round(d.depletion_age.p50), early: Math.round(d.depletion_age.p10) }) : t("in keinem Verlauf aufgebraucht")}</div></div>
        <div className="card stat"><div className="label">{t("Sichere Entnahme (95 %)")}</div>
          <div className="value">{fmtEur(d?.safe.p95)}</div>
          <div className="sub">{t("90 %: {a} · 99 %: {b} · fester Betrag", { a: fmtEur(d?.safe.p90), b: fmtEur(d?.safe.p99) })}</div></div>
        <div className="card stat"><div className="label">{t("Entnahmequote zu Beginn")}</div>
          <div className="value">{fmtPct(d?.initial_rate)}</div>
          <div className="sub">{t("4 %-Regel wäre {amount} / Monat netto", { amount: fmtEur(d?.four_percent) })}</div></div>
        {strategy === "fixed"
          ? <div className="card stat"><div className="label">{t("Restvermögen mit {age}", { age: settings.horizon_age ?? 95 })}</div>
            <div className="value">{fmtEur(d?.end_wealth.p50)}</div><div className="sub">{t("Median · 10 %: {amount}", { amount: fmtEur(d?.end_wealth.p10) })}</div></div>
          : <div className="card stat"><div className="label">{t("Konsum typisch / schlecht")}</div>
            <div className="value">{fmtEur(d?.median_consumption)}</div><div className="sub">{t("schlechte Jahre (10 %): {amount}", { amount: fmtEur(d?.worst_consumption_p10) })}</div></div>}
      </div>

      <div className={"grid " + (strategy === "fixed" ? "" : "g2")} style={{ marginBottom: 16 }}>
        <div className="card">
          <h2>{t("Vermögen")}</h2>
          <p className="small muted" style={{ marginTop: -6 }}>{t("Achse auf die mittleren Verläufe begrenzt – die besten 25 % liegen teils darüber.")}</p>
          <AgeBandChart rows={d?.rows ?? []} prefix="p" markers={markers} />
        </div>
        {strategy !== "fixed" && (
          <div className="card">
            <h2>{t("Konsum pro Monat")}</h2>
            <AgeBandChart rows={d?.rows ?? []} prefix="c" markers={markers} refY={consumption ?? undefined} refLabel={t("Wunsch")} />
          </div>
        )}
      </div>

      <div className="grid g2" style={{ marginBottom: 16 }}>
        <div className="card">
          <h2>{t("Wie viel ist drin?")}</h2>
          <p className="small muted" style={{ marginTop: -6 }}>{t("Erfolgsquote bei festem monatlichem Konsum – mit gleichem Startkapital und gleichen Marktverläufen.")}</p>
          <div style={{ height: 240 }}>
            <ResponsiveContainer>
              <LineChart data={d?.curve ?? []} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
                <CartesianGrid vertical={false} stroke="var(--grid)" />
                <XAxis dataKey="consumption" type="number" domain={[0, "dataMax"]} tickFormatter={(v) => fmtCompact(v)}
                  ticks={niceTicks(d?.curve?.[d.curve.length - 1]?.consumption ?? 0)}
                  stroke="var(--axis)" tick={{ fill: "var(--text-2)", fontSize: 12 }} tickLine={false} />
                <YAxis domain={[0, 1]} tickFormatter={(v) => fmtPct(Math.round(v * 100) / 100)} width={48} stroke="transparent" tick={{ fill: "var(--text-2)", fontSize: 12 }} />
                {consumption !== null && <ReferenceLine x={consumption} stroke="var(--text-2)" label={{ value: t("dein Konsum"), position: "insideTopRight", fill: "var(--text-2)", fontSize: 11 }} />}
                <ReferenceLine y={0.95} stroke="var(--grid)" />
                <Tooltip content={({ active, payload }) => active && payload?.length ? (
                  <div className="tt"><div className="tt-date">{t("{amount} / Monat", { amount: fmtEur(payload[0].payload.consumption) })}</div>
                    <div className="tt-row"><span>{t("Geld reicht")}</span><strong>{fmtPct(Math.round(payload[0].payload.success * 100) / 100)}</strong></div></div>) : null} />
                <Line dataKey="success" stroke="var(--series-1)" strokeWidth={2} dot={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div className="grid" style={{ gap: 16 }}>
          <PensionCard info={d?.pension} fireAge={d?.start_age} />
          <LifeEvents compact />
        </div>
      </div>
      <p className="small muted">
        {t("Annahmen: Depotaufteilung, Renditen und Risiken wie auf der Seite Projektion (jährliches Rebalancing), Steuer pauschal {tax} auf Entnahmen, Renten laut Karte „Rente bei FIRE“ (bAV ist nicht Teil des Startkapitals). Fällt das Depot auf null, bleiben nur die Renten.", { tax: fmtPct(1 - (d?.tax_factor ?? 0.8145)) })}
      </p>
    </>
  );
}
