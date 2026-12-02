import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { get, Holding, Summary } from "../api";
import { CATEGORY_LABELS, CATEGORY_ORDER, fmtDate, fmtEur, fmtNum, fmtPct } from "../format";
import { t } from "../i18n";
import { useTT, useTTParams } from "../timetravel";

export function PriceSource({ h }: { h: Pick<Holding, "price_source" | "price_date"> }) {
  if (!h.price_source) return null;
  return h.price_source === "market"
    ? <span className="pill market" title={t("Marktkurs vom {date}", { date: fmtDate(h.price_date) })}>{t("Markt")}</span>
    : <span className="pill" title={t("Eigener Kurs vom {date}", { date: fmtDate(h.price_date) })}>{t("manuell")}</span>;
}

export default function Holdings() {
  const p = useTTParams();
  const { asOf } = useTT();
  const nav = useNavigate();
  const [showClosed, setShowClosed] = useState(false);
  const [q, setQ] = useState("");
  const data = useQuery<{ holdings: Holding[]; summary: Summary }>({
    queryKey: ["holdings", p, showClosed], queryFn: () => get("/holdings", { ...p, include_closed: showClosed }),
  });
  const hs = (data.data?.holdings ?? []).filter((h) => !q || (h.name + " " + (h.institution ?? "")).toLowerCase().includes(q.toLowerCase()));
  const nw = data.data?.summary.net_worth ?? 0;
  const groups = CATEGORY_ORDER.map((c) => ({ c, rows: hs.filter((h) => h.category === c) })).filter((g) => g.rows.length);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t("Vermögen")}</h1>
          <p>{t("Alle Positionen am {date}", { date: fmtDate(asOf) })} · {t("Net Worth")} {fmtEur(nw)}</p>
        </div>
        <div className="row">
          <input placeholder={t("Suchen…")} value={q} onChange={(e) => setQ(e.target.value)} />
          <label className="check"><input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} /> {t("Leere/geschlossene zeigen")}</label>
        </div>
      </div>
      <div className="card table-wrap" style={{ padding: 0 }}>
        <table>
          <thead>
            <tr>
              <th>{t("Position")}</th><th>{t("Institut")}</th><th className="num">{t("Menge")}</th><th className="num">{t("Kurs")}</th>
              <th className="num">{t("Wert")}</th><th className="num">{t("Anteil")}</th><th>{t("Stand")}</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => {
              const sub = g.rows.filter((r) => r.include_in_networth).reduce((a, b) => a + b.value, 0);
              return [
                <tr className="group" key={g.c}>
                  <td colSpan={4}>{CATEGORY_LABELS[g.c] ?? g.c}</td>
                  <td className="num">{fmtEur(sub)}</td>
                  <td className="num">{nw ? fmtPct(sub / nw) : ""}</td>
                  <td />
                </tr>,
                ...g.rows.map((h) => (
                  <tr key={h.asset_id} className={"clickable" + (h.include_in_networth ? "" : " excluded")}
                    onClick={() => nav(`/vermoegen/${h.asset_id}${window.location.search}`)}>
                    <td>{h.name}{!h.include_in_networth && <span className="pill" style={{ marginLeft: 6 }}>{t("nicht im Net Worth")}</span>}</td>
                    <td className="muted">{h.institution && !h.name.includes(h.institution) ? h.institution : ""}</td>
                    <td className="num">{h.quantity !== null ? `${fmtNum(h.quantity)} ${h.unit ? t(h.unit) : ""}` : ""}</td>
                    <td className="num">{h.instrument_id && h.price !== null ? <>{fmtEur(h.price, 2)} <PriceSource h={h} /></> : ""}</td>
                    <td className="num">{fmtEur(h.value)}</td>
                    <td className="num muted">{nw && h.include_in_networth ? fmtPct(h.value / nw) : ""}</td>
                    <td className={"small " + (h.stale_days > 90 ? "neg" : "muted")} title={t("Datum der letzten Erfassung")}>{fmtDate(h.observed)}</td>
                  </tr>
                )),
              ];
            })}
          </tbody>
          <tfoot>
            <tr><td colSpan={4}>{t("Net Worth")}</td><td className="num">{fmtEur(nw)}</td><td /><td /></tr>
          </tfoot>
        </table>
      </div>
    </>
  );
}
