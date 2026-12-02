import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { get, Json, send } from "../api";
import { Legend, Series, TimeChart } from "../components/charts";
import { fmtDate, fmtEur } from "../format";
import { t } from "../i18n";

const STATUS: Record<string, [string, string]> = {
  ok: ["ok", "✓ aktiv"], accepted: ["ok", "✓ akzeptiert"], suspect: ["warn", "⚠ prüfen"], error: ["bad", "✕ Fehler"],
  pending: ["", "… ausstehend"], manual: ["", "manuell"],
};
const CMP: Series[] = [
  { key: "fetched", label: "Abgerufen", color: "var(--series-1)" },
  { key: "manual", label: "Eigene Kurse", color: "var(--series-2)" },
];

/** price_message from the backend: "EUR · Abruf/Eigener Kurs = 1.02 (Median über 3 Stichtage)" etc. */
function priceMsg(m: string | null | undefined) {
  if (!m) return "";
  return m.split(" · ").map((part) => {
    const x = /^Abruf\/Eigener Kurs = ([\d.]+) \(Median über (\d+) Stichtage\)$/.exec(part);
    return x ? t("Abruf/Eigener Kurs = {ratio} (Median über {n} Stichtage)", { ratio: x[1], n: x[2] }) : t(part);
  }).join(" · ");
}

export default function Prices() {
  const qc = useQueryClient();
  const list = useQuery<Json[]>({ queryKey: ["instruments"], queryFn: () => get("/instruments") });
  const [sym, setSym] = useState<Record<number, string>>({});
  const [open, setOpen] = useState<number | null>(null);
  const [onlyHeld, setOnlyHeld] = useState(true);
  const done = () => { qc.invalidateQueries(); };
  const patch = useMutation({ mutationFn: ({ id, body }: { id: number; body: Json }) => send("PATCH", `/instruments/${id}`, body), onSuccess: done });
  const run = useMutation({ mutationFn: () => send("POST", "/prices/run"), onSuccess: done });
  const held = useQuery<Json>({ queryKey: ["holdings-now"], queryFn: () => get("/holdings") });
  const heldIds = new Set((held.data?.holdings ?? []).map((h: Json) => h.instrument_id));
  const rows = (list.data ?? []).filter((i) => !onlyHeld || heldIds.has(i.id));

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t("Kurse")}</h1>
          <p>{t("Tägliche Kurse von Yahoo Finance (22:15 Uhr), in Euro umgerechnet. Gesendet wird nur das Symbol.")}</p>
        </div>
        <div className="row">
          <label className="check"><input type="checkbox" checked={onlyHeld} onChange={(e) => setOnlyHeld(e.target.checked)} /> {t("Nur aktuelle Bestände")}</label>
          <button className="primary" disabled={run.isPending} onClick={() => run.mutate()}>{run.isPending ? t("Lade…") : t("Jetzt abrufen")}</button>
        </div>
      </div>
      <div className="notice" style={{ marginBottom: 16 }}>
        {t("Plausibilitätsprüfung: Abgerufene Kurse werden mit deinen eigenen Kursen (Check-ins) verglichen. Weichen sie um mehr als 15 % ab, wird das Symbol nicht verwendet, bis du es korrigierst oder akzeptierst. Ohne Symbol gilt dein zuletzt erfasster Kurs.")}
      </div>
      <div className="card table-wrap" style={{ padding: 0 }}>
        <table>
          <thead><tr><th>{t("Instrument")}</th><th>{t("Symbol")}</th><th>{t("Status")}</th><th>{t("Prüfung")}</th><th className="num">{t("Letzter Kurs")}</th><th /></tr></thead>
          <tbody>
            {rows.map((i) => {
              const [cls, label] = STATUS[i.price_status] ?? ["", i.price_status];
              return [
                <tr key={i.id}>
                  <td>{i.name}{i.variant && <span className="muted small"> · {i.variant}</span>}</td>
                  <td>
                    <input style={{ width: 110 }} value={sym[i.id] ?? i.symbol ?? ""} placeholder="—"
                      onChange={(e) => setSym({ ...sym, [i.id]: e.target.value })}
                      onBlur={() => { if (sym[i.id] !== undefined && sym[i.id] !== (i.symbol ?? "")) patch.mutate({ id: i.id, body: { symbol: sym[i.id] } }); }}
                      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} aria-label={t("Symbol {name}", { name: i.name })} />
                  </td>
                  <td><span className={"pill " + cls}>{t(label)}</span></td>
                  <td className="small muted" style={{ maxWidth: 320 }}>{priceMsg(i.price_message)}</td>
                  <td className="num">{i.last_price !== null ? <>{fmtEur(i.last_price, 2)}<div className="small muted">{fmtDate(i.last_price_date)}</div></> : "—"}</td>
                  <td className="num" style={{ whiteSpace: "nowrap" }}>
                    {i.price_status === "suspect" && <button onClick={() => patch.mutate({ id: i.id, body: { accept: true } })}>{t("Akzeptieren")}</button>}
                    {i.price_status === "accepted" && <button className="ghost" onClick={() => patch.mutate({ id: i.id, body: { accept: false } })}>{t("Prüfung aktivieren")}</button>}
                    {i.symbol && <button className="ghost" onClick={() => setOpen(open === i.id ? null : i.id)}>{t("Vergleich")}</button>}
                  </td>
                </tr>,
                open === i.id && <tr key={i.id + "-c"}><td colSpan={6}><PriceCompare id={i.id} /></td></tr>,
              ];
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

function PriceCompare({ id }: { id: number }) {
  const d = useQuery<Json>({ queryKey: ["iprices", id], queryFn: () => get(`/instruments/${id}/prices`) });
  if (!d.data) return <span className="muted">{t("Lade…")}</span>;
  const byDate: Record<string, Json> = {};
  d.data.fetched.forEach((p: Json, n: number) => { if (n % 3 === 0) byDate[p.date] = { date: p.date, fetched: p.price }; });
  d.data.manual.forEach((p: Json) => { byDate[p.date] = { ...(byDate[p.date] ?? { date: p.date }), manual: p.price }; });
  const data = Object.values(byDate).sort((a, b) => (a.date < b.date ? -1 : 1));
  const cmp = CMP.map((s) => ({ ...s, label: t(s.label) }));
  return (
    <div>
      <Legend series={cmp} />
      <TimeChart data={data} series={cmp} height={220} />
    </div>
  );
}
