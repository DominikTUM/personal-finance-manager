import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { get, Json } from "../api";
import { DivergingBars } from "../components/charts";
import { addDays, CATEGORY_LABELS, fmtDate, fmtDateTime, fmtEur, fmtNum, fmtSigned, KIND_LABELS } from "../format";
import { lazyLabels, t, tData } from "../i18n";
import { useTT } from "../timetravel";

const KIND_PILL: Record<string, string> = lazyLabels({ checkin: "Check-in", edit: "Korrektur", trade: "Kauf/Verkauf", plan: "Budget" });

export default function Changes() {
  const { asOf, knownAt } = useTT();
  const [a, setA] = useState(addDays(asOf, -30));
  const [b, setB] = useState(asOf);
  const diff = useQuery<Json>({ queryKey: ["diff", a, b, knownAt], queryFn: () => get("/diff", { a, b, known_at: knownAt ?? undefined }) });
  const log = useQuery<Json>({ queryKey: ["changes", 300], queryFn: () => get("/changes", { limit: 300 }) });
  const [open, setOpen] = useState<number | null>(null);
  const d = diff.data;
  const rows: Json[] = (d?.rows ?? []).filter((r: Json) => r.include_in_networth);
  const total = d ? d.b.net_worth - d.a.net_worth : 0;
  const presets: [string, number][] = [[t("30 T"), 30], [t("90 T"), 90], [t("1 J"), 365], [t("3 J"), 1095]];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t("Änderungen")}</h1>
          <p>{t("Was hat sich zwischen zwei Tagen verändert – und warum?")}</p>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="row" style={{ justifyContent: "space-between", marginBottom: 16 }}>
          <div className="row">
            <label className="field">{t("Von")}<input type="date" value={a} onChange={(e) => setA(e.target.value)} /></label>
            <label className="field">{t("Bis")}<input type="date" value={b} onChange={(e) => setB(e.target.value)} /></label>
            <div className="seg" style={{ marginTop: 16 }}>
              {presets.map(([l, n]) => <button key={l} onClick={() => { setB(asOf); setA(addDays(asOf, -n)); }}>{l}</button>)}
            </div>
          </div>
        </div>
        {d && (
          <div className="grid g4" style={{ marginBottom: 18 }}>
            <div className="stat"><div className="label">{t("Net Worth")} {fmtDate(a)}</div><div className="value">{fmtEur(d.a.net_worth)}</div></div>
            <div className="stat"><div className="label">{t("Net Worth")} {fmtDate(b)}</div><div className="value">{fmtEur(d.b.net_worth)}</div>
              <div className="sub"><span className={total >= 0 ? "pos" : "neg"}>{fmtSigned(total)}</span></div></div>
            <div className="stat"><div className="label">{t("durch Zu-/Abflüsse")}</div><div className="value">{fmtSigned(d.flow_effect)}</div>
              <div className="sub">{t("Käufe, Verkäufe, Kontostände, Schulden")}</div></div>
            <div className="stat"><div className="label">{t("durch Kursentwicklung")}</div><div className="value">{fmtSigned(d.price_effect)}</div>
              <div className="sub">{t("Marktbewegung bei gleicher Menge")}</div></div>
          </div>
        )}
        <h3>{t("Größte Veränderungen")}</h3>
        <DivergingBars items={rows.slice(0, 12).map((r) => ({ label: r.name + (r.institution && !r.name.includes(r.institution) ? ` · ${r.institution}` : ""), value: r.delta }))} />
        {rows.length > 0 && (
          <details style={{ marginTop: 16 }}>
            <summary className="muted">{t("Alle {n} Positionen als Tabelle", { n: rows.length })}</summary>
            <div className="table-wrap">
              <table>
                <thead><tr><th>{t("Position")}</th><th>{t("Art")}</th><th className="num">{t("Vorher")}</th><th className="num">{t("Nachher")}</th><th className="num">{t("Menge")}</th><th className="num">{t("Zu-/Abfluss")}</th><th className="num">{t("Kurs")}</th><th className="num">Δ</th></tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.asset_id}>
                      <td><Link to={`/vermoegen/${r.asset_id}`}>{r.name}</Link> <span className="muted small">{CATEGORY_LABELS[r.category]}</span></td>
                      <td><span className="pill">{r.kind === "new" ? t("neu") : r.kind === "closed" ? t("aufgelöst") : t("geändert")}</span></td>
                      <td className="num">{fmtEur(r.value_a)}</td><td className="num">{fmtEur(r.value_b)}</td>
                      <td className="num small">{r.quantity_a !== r.quantity_b && r.quantity_b !== null ? `${fmtNum(r.quantity_a)} → ${fmtNum(r.quantity_b)}` : ""}</td>
                      <td className="num">{fmtSigned(r.flow_effect)}</td><td className="num">{r.price_effect ? fmtSigned(r.price_effect) : ""}</td>
                      <td className={"num " + (r.delta >= 0 ? "pos" : "neg")}>{fmtSigned(r.delta)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        )}
      </div>

      <div className="card table-wrap">
        <h2>{t("Änderungsprotokoll")}</h2>
        <p className="small muted" style={{ marginTop: -6 }}>{t("Jede Erfassung, jeder Import und jede Korrektur – unveränderlich gespeichert.")}</p>
        <table>
          <thead><tr><th>{t("Erfasst")}</th><th>{t("Gültig für")}</th><th>{t("Art")}</th><th>{t("Beschreibung")}</th><th className="num">{t("Einträge")}</th></tr></thead>
          <tbody>
            {(log.data?.batches ?? []).map((bt: Json) => [
              <tr key={bt.id} className="clickable" onClick={() => setOpen(open === bt.id ? null : bt.id)}>
                <td className="small">{fmtDateTime(bt.recorded_at)}</td>
                <td className="small">{fmtDate(bt.valid_date)}</td>
                <td><span className="pill">{KIND_PILL[bt.kind] ?? t(bt.kind)}</span></td>
                <td>{tData(bt.label)}</td>
                <td className="num">{bt.n_observations + bt.n_plan}</td>
              </tr>,
              open === bt.id && <tr key={bt.id + "-d"}><td colSpan={5} style={{ background: "var(--surface-2)" }}><BatchDetail id={bt.id} /></td></tr>,
            ])}
          </tbody>
        </table>
      </div>
    </>
  );
}

function BatchDetail({ id }: { id: number }) {
  const d = useQuery<Json>({ queryKey: ["batch", id], queryFn: () => get(`/batches/${id}`) });
  if (!d.data) return <span className="muted">{t("Lade…")}</span>;
  const obs: Json[] = d.data.observations;
  const plan: Json[] = d.data.plan_values;
  return (
    <div className="table-wrap">
      {obs.length > 0 && (
        <table>
          <thead><tr><th>{t("Position")}</th><th className="num">{t("Menge")}</th><th className="num">{t("Vorher")}</th><th className="num">{t("Neu")}</th><th className="num">Δ</th><th>{t("Notiz")}</th></tr></thead>
          <tbody>
            {obs.map((o) => {
              const prev = o.previous?.value ?? null;
              const delta = o.value !== null && prev !== null ? o.value - prev : null;
              return (
                <tr key={o.id}>
                  <td><Link to={`/vermoegen/${o.asset_id}`}>{o.name}</Link></td>
                  <td className="num small">{o.instrument_id && o.quantity !== null && !o.is_deleted
                    ? (o.previous?.quantity != null && o.previous.quantity !== o.quantity ? `${fmtNum(o.previous.quantity)} → ${fmtNum(o.quantity)}` : fmtNum(o.quantity)) : ""}</td>
                  <td className="num muted">{prev !== null ? fmtEur(prev, 2) : "—"}</td>
                  <td className="num">{o.is_deleted ? t("entfernt") : fmtEur(o.value, 2)}</td>
                  <td className={"num " + (delta === null ? "" : delta >= 0 ? "pos" : "neg")}>{delta === null ? t("neu") : Math.abs(delta) < 0.005 ? "" : fmtSigned(delta, 2)}</td>
                  <td className="small muted">{tData(o.note)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {plan.length > 0 && (
        <table>
          <thead><tr><th>{t("Budgetzeile")}</th><th>{t("Szenario")}</th><th>{t("Art")}</th><th className="num">{t("€ / Monat")}</th><th>{t("Status")}</th></tr></thead>
          <tbody>
            {plan.map((v) => (
              <tr key={v.id}><td>{v.name}</td><td>{v.scenario}</td><td className="muted">{KIND_LABELS[v.kind]}</td>
                <td className="num">{fmtEur(v.monthly_amount, 2)}</td><td className="small muted">{v.active ? "" : t("inaktiv")} {tData(v.note)}</td></tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
