import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { get, Json, send } from "../api";
import { TimeChart } from "../components/charts";
import { CATEGORY_LABELS, CURRENCIES, fmtDate, fmtDateTime, fmtEur, fmtMoney, fmtNum, isoToday, amountText, numText, parseAmount, parseNum } from "../format";
import { locale, t, tData } from "../i18n";
import { useTT } from "../timetravel";
import { PriceSource } from "./Holdings";

const LIQ = ["Ultra", "Hoch", "Mittel", "Schwach"];

export default function AssetDetail() {
  const { id } = useParams();
  const { asOf, setAsOf, knownAt } = useTT();
  const qc = useQueryClient();
  const d = useQuery<Json>({ queryKey: ["asset", id, knownAt], queryFn: () => get(`/assets/${id}`, { known_at: knownAt ?? undefined }) });
  const [edit, setEdit] = useState<Json | null>(null);
  const [corr, setCorr] = useState<{ id: number; quantity?: string; value?: string; unit_price?: string; currency?: string } | null>(null);
  const invalidate = () => qc.invalidateQueries();
  const patch = useMutation({ mutationFn: (b: Json) => send("PATCH", `/assets/${id}`, b), onSuccess: () => { setEdit(null); invalidate(); } });
  const correct = useMutation({
    mutationFn: (c: Json) => send("POST", `/observations/${c.id}/correct`, {
      quantity: c.quantity !== undefined && c.quantity !== "" ? parseNum(c.quantity) : null,
      unit_price: c.unit_price ? parseNum(c.unit_price) : null,
      value: c.value !== undefined && c.value !== "" ? parseAmount(c.value, c.currency ?? "EUR") : null,
      currency: c.currency ?? "EUR",
    }),
    onSuccess: () => { setCorr(null); invalidate(); },
  });
  const [trade, setTrade] = useState<TradeForm | null>(null);
  const tradeMut = useMutation({
    mutationFn: (f: TradeForm) => send("POST", `/assets/${id}/trade`, {
      side: f.side, valid_date: f.date, quantity: parseAmount(f.quantity, "EUR"),
      unit_price: f.unit_price.trim() ? parseAmount(f.unit_price, "EUR") : null, note: f.note.trim() || null,
    }),
    onSuccess: () => { setTrade(null); invalidate(); },
  });
  const nav = useNavigate();
  const [closing, setClosing] = useState<string | null>(null);
  const closeAsset = useMutation({
    mutationFn: (d: string) => send("POST", `/assets/${id}/close`, { valid_date: d }),
    onSuccess: () => { setClosing(null); invalidate(); },
  });
  const deleteAsset = useMutation({
    mutationFn: () => send("POST", `/assets/${id}/delete`),
    onSuccess: () => { invalidate(); nav(`/vermoegen${window.location.search}`); },
  });
  const del = useMutation({ mutationFn: (oid: number) => send("POST", `/observations/${oid}/delete`), onSuccess: invalidate });

  if (!d.data) return <div className="empty">{t("Lade…")}</div>;
  const a = d.data.asset;
  const pos = d.data.position;
  const isInst = !!a.instrument_id;

  // quantity change of every effective entry against the previous effective one (buy / sell)
  const eff: Json[] = d.data.observations.filter((o: Json) => o.effective && !o.is_deleted && o.quantity !== null);
  const qtyDelta = new Map<number, number>();
  eff.forEach((o, i) => qtyDelta.set(o.id, o.quantity - (eff[i + 1]?.quantity ?? 0)));

  const oldQty: number = pos?.quantity ?? 0;
  const tq = trade ? parseAmount(trade.quantity || "0", "EUR") : 0;
  const tp = trade && trade.unit_price.trim() ? parseAmount(trade.unit_price, "EUR") : null;
  const newQty = !trade ? oldQty : trade.side === "buy" ? oldQty + tq : trade.side === "sell" ? oldQty - tq : tq;
  const tradeErr = !trade ? null
    : !Number.isFinite(tq) || tq < 0 || (trade.side !== "set" && tq === 0) ? t("Bitte eine Menge größer 0 eingeben.")
    : tp !== null && (!Number.isFinite(tp) || tp < 0) ? t("Kurs ungültig.")
    : newQty < -1e-9 ? t("Verkauf größer als der Bestand.")
    : Math.abs(newQty - oldQty) < 1e-12 && tp === null ? t("Keine Änderung der Menge.") : null;

  return (
    <>
      <div className="page-head">
        <div>
          <div className="small"><Link to={`/vermoegen${window.location.search}`}>← {t("Vermögen")}</Link></div>
          <h1>{a.name}</h1>
          <p>{CATEGORY_LABELS[a.category]}{a.institution && <> · {a.institution}</>}{a.liquidity && <> · {t("Liquidität {l}", { l: t(a.liquidity) })}</>}
            {!a.include_in_networth && <> · <span className="pill">{t("nicht im Net Worth")}</span></>}{a.archived && <> · <span className="pill">{t("archiviert")}</span></>}</p>
        </div>
        <div className="row">
          {isInst && <button className="primary" onClick={() => setTrade({ side: "buy", date: isoToday(), quantity: "", unit_price: "", note: "" })}>{t("Kauf / Verkauf")}</button>}
          <button onClick={() => setEdit({ ...a })}>{t("Bearbeiten")}</button>
          {pos && Math.abs(pos.value) > 0.004 && <button onClick={() => setClosing(isoToday())}>{t("Position schließen")}</button>}
          <button className="ghost danger" onClick={() =>
            confirm(t("„{name}“ löschen?\n\nNur für versehentlich angelegte Positionen: alle Einträge werden entfernt, auch in der Vergangenheit (bleibt im Audit-Log). Für Verkauf / Kontoauflösung „Position schließen“ verwenden.", { name: a.name }))
            && deleteAsset.mutate()}>{t("Löschen")}</button>
        </div>
      </div>

      {trade && (
        <div className="card" style={{ marginBottom: 16 }}>
          <h2>{t("Kauf / Verkauf erfassen")}</h2>
          <p className="small muted">{t("Die Menge wird ab dem Datum geändert. Der Vorgang steht mit Datum, Zeitstempel und Mengenänderung im Audit-Trail; frühere Stände bleiben erhalten.")}</p>
          <div className="row">
            <div className="seg" style={{ marginTop: 16 }}>
              {([["buy", "Kauf"], ["sell", "Verkauf"], ["set", "Bestand setzen"]] as const).map(([k, l]) =>
                <button key={k} className={trade.side === k ? "on" : ""} onClick={() => setTrade({ ...trade, side: k })}>{t(l)}</button>)}
            </div>
            <label className="field">{t("Datum")}<input type="date" value={trade.date} max={isoToday()} onChange={(e) => setTrade({ ...trade, date: e.target.value })} /></label>
            <label className="field">{trade.side === "set" ? t("Neue Gesamtmenge") : t("Menge")}{a.unit ? ` (${t(a.unit)})` : ""}
              <input className="num-in" inputMode="decimal" value={trade.quantity} onChange={(e) => setTrade({ ...trade, quantity: e.target.value })} /></label>
            <label className="field">{t("Kurs € (optional)")}
              <input className="num-in" inputMode="decimal" placeholder={pos?.price ? numText(pos.price) : ""} value={trade.unit_price}
                onChange={(e) => setTrade({ ...trade, unit_price: e.target.value })} /></label>
            <label className="field" style={{ minWidth: 220 }}>{t("Notiz")}<input value={trade.note} placeholder={t("z. B. Sparplan, Nachkauf")} onChange={(e) => setTrade({ ...trade, note: e.target.value })} /></label>
          </div>
          <p className="small" style={{ marginTop: 10 }}>
            {t("Menge")}: {fmtNum(oldQty)} → <strong>{tradeErr ? "—" : fmtNum(newQty)}</strong>
            {!tradeErr && trade.side !== "set" && tp !== null && <span className="muted"> · {t("Betrag")} {fmtEur(tq * tp, 2)}</span>}
            {tradeErr && <span className="neg"> · {tradeErr}</span>}
          </p>
          {tradeMut.isError && <p className="small neg">{errText(tradeMut.error)}</p>}
          <div className="row">
            <button className="primary" disabled={!!tradeErr || !trade.date || tradeMut.isPending} onClick={() => tradeMut.mutate(trade)}>{t("Speichern")}</button>
            <button className="ghost" onClick={() => { setTrade(null); tradeMut.reset(); }}>{t("Abbrechen")}</button>
          </div>
        </div>
      )}

      {closing !== null && (
        <div className="card" style={{ marginBottom: 16 }}>
          <h2>{t("Position schließen")}</h2>
          <p className="small muted">{t("Verkauft oder Konto aufgelöst: ab diesem Datum Wert 0, die Historie davor bleibt erhalten. Die Position wird archiviert.")}</p>
          <div className="row">
            <label className="field">{t("Geschlossen am")}<input type="date" value={closing} max={isoToday()} onChange={(e) => setClosing(e.target.value)} /></label>
            <button className="primary" disabled={!closing || closeAsset.isPending} onClick={() => closeAsset.mutate(closing)}>{t("Schließen")}</button>
            <button className="ghost" onClick={() => setClosing(null)}>{t("Abbrechen")}</button>
          </div>
        </div>
      )}

      {edit && (
        <div className="card" style={{ marginBottom: 16 }}>
          <h2>{t("Stammdaten bearbeiten")}</h2>
          <div className="row">
            <label className="field">{t("Name")}<input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
            <label className="field">{t("Kategorie")}
              <select value={edit.category} onChange={(e) => setEdit({ ...edit, category: e.target.value })}>
                {Object.entries(CATEGORY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            <label className="field">{t("Institut")}<input value={edit.institution ?? ""} onChange={(e) => setEdit({ ...edit, institution: e.target.value })} /></label>
            <label className="field">{t("Liquidität")}
              <select value={edit.liquidity ?? ""} onChange={(e) => setEdit({ ...edit, liquidity: e.target.value })}>
                <option value="">—</option>{LIQ.map((l) => <option key={l} value={l}>{t(l)}</option>)}
              </select>
            </label>
            {!isInst && <label className="field">{t("Währung")}
              <select value={edit.currency ?? "EUR"} onChange={(e) => setEdit({ ...edit, currency: e.target.value })}>
                {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>}
            <label className="check"><input type="checkbox" checked={edit.include_in_networth} onChange={(e) => setEdit({ ...edit, include_in_networth: e.target.checked })} /> {t("Im Net Worth")}</label>
            <label className="check"><input type="checkbox" checked={edit.archived} onChange={(e) => setEdit({ ...edit, archived: e.target.checked })} /> {t("Archiviert")}</label>
          </div>
          <p className="small muted">{t("„Im Net Worth“ gilt für neue Einträge; ältere Einträge behalten, was damals gezählt wurde.")}</p>
          <div className="row">
            <button className="primary" onClick={() => patch.mutate({
              name: edit.name, category: edit.category, institution: edit.institution, liquidity: edit.liquidity,
              include_in_networth: edit.include_in_networth, archived: edit.archived,
              ...(!isInst ? { currency: edit.currency ?? "EUR" } : {}),
            })}>{t("Speichern")}</button>
            <button className="ghost" onClick={() => setEdit(null)}>{t("Abbrechen")}</button>
          </div>
        </div>
      )}

      <div className="grid g3" style={{ marginBottom: 16 }}>
        <div className="card stat"><div className="label">{t("Wert heute")}</div><div className="value">{fmtEur(pos?.value)}</div>
          {pos?.orig_currency && <div className="sub">{fmtMoney(pos.orig_amount, pos.orig_currency)} · {t("Kurs {rate} {cur}/€", { rate: Math.round(pos.fx_rate).toLocaleString(locale()), cur: pos.orig_currency })}</div>}</div>
        {isInst && <div className="card stat"><div className="label">{t("Menge")}</div><div className="value">{fmtNum(pos?.quantity)}</div><div className="sub">{a.unit ? t(a.unit) : a.unit}</div></div>}
        {isInst && <div className="card stat"><div className="label">{t("Kurs")}</div><div className="value">{fmtEur(pos?.price, 2)}</div>
          <div className="sub">{pos && <PriceSource h={pos} />} {fmtDate(pos?.price_date)}
            {d.data.instrument?.symbol && <span>· {d.data.instrument.symbol}</span>}</div></div>}
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <h2>{t("Wertverlauf")}</h2>
        <TimeChart data={d.data.series} series={[{ key: "value", label: t("Wert"), color: "var(--series-1)", area: true }]}
          marker={asOf} onPick={setAsOf} height={240} />
      </div>

      <div className="card table-wrap">
        <h2>{t("Historie (Audit-Trail)")}</h2>
        <p className="small muted" style={{ marginTop: -6 }}>{t("Jeder Eintrag bleibt erhalten. Korrekturen werden als neue Zeile erfasst; die überholte Zeile ist durchgestrichen.")}</p>
        <table>
          <thead><tr><th>{t("Gültig am")}</th><th>{t("Erfasst")}</th>{isInst && <th className="num">{t("Menge")}</th>}{isInst && <th className="num">{t("Δ Menge")}</th>}{isInst && <th className="num">{t("Kurs")}</th>}<th className="num">{t("Wert")}</th><th>{t("Quelle")}</th><th /></tr></thead>
          <tbody>
            {d.data.observations.map((o: Json) => (
              <tr key={o.id} className={o.effective && !o.is_deleted ? "" : "superseded"}>
                <td>{fmtDate(o.valid_date)}</td>
                <td className="small muted">{fmtDateTime(o.recorded_at)}</td>
                {isInst && <td className="num">{corr?.id === o.id ? <input className="num-in" value={corr!.quantity ?? ""} onChange={(e) => setCorr({ ...corr!, quantity: e.target.value })} /> : fmtNum(o.quantity)}</td>}
                {isInst && <td className="num">{qtyDelta.has(o.id) && Math.abs(qtyDelta.get(o.id)!) > 1e-9 &&
                  <span className={qtyDelta.get(o.id)! > 0 ? "pos" : "neg"}>{qtyDelta.get(o.id)! > 0 ? "+" : "−"}{fmtNum(Math.abs(qtyDelta.get(o.id)!))}</span>}</td>}
                {isInst && <td className="num">{corr?.id === o.id ? <input className="num-in" value={corr!.unit_price ?? ""} onChange={(e) => setCorr({ ...corr!, unit_price: e.target.value })} /> : (o.unit_price !== null ? fmtEur(o.unit_price, 2) : "")}</td>}
                <td className="num">{corr?.id === o.id && !isInst ? <input className="num-in" value={corr!.value ?? ""} onChange={(e) => setCorr({ ...corr!, value: e.target.value })} /> : (o.is_deleted ? t("entfernt") : <>{o.orig_currency ? fmtMoney(o.orig_amount, o.orig_currency) : fmtEur(o.value, 2)}
                  {o.orig_currency && <div className="small muted">≈ {fmtEur(o.value, 2)} · {t("Kurs {rate}", { rate: Math.round(o.fx_rate).toLocaleString(locale()) })}</div>}</>)}
                  {corr?.id === o.id && !isInst && <span className="small muted"> {corr!.currency}</span>}</td>
                <td className="small muted">{tData(o.batch_label)}{o.note && <> · {tData(o.note)}</>}</td>
                <td className="num">
                  {o.effective && !o.is_deleted && (corr?.id === o.id ? (
                    <><button className="primary" onClick={() => correct.mutate(corr)}>{t("Speichern")}</button> <button className="ghost" onClick={() => setCorr(null)}>×</button></>
                  ) : (
                    <><button className="ghost" onClick={() => setCorr({ id: o.id, quantity: o.quantity != null ? numText(o.quantity) : undefined, unit_price: o.unit_price != null ? numText(o.unit_price) : undefined,
                        value: (o.orig_currency ? o.orig_amount : o.value) != null ? amountText(o.orig_currency ? o.orig_amount : o.value, o.orig_currency ?? "EUR") : undefined, currency: o.orig_currency ?? "EUR" })}>{t("Korrigieren")}</button>
                      <button className="ghost danger" onClick={() => confirm(t("Eintrag entfernen? (wird als Löschung protokolliert)")) && del.mutate(o.id)}>{t("Entfernen")}</button></>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {d.data.audit.length > 1 && (
          <details style={{ marginTop: 12 }}>
            <summary className="small muted">{t("Stammdaten-Änderungen ({n})", { n: d.data.audit.length })}</summary>
            <ul className="small">
              {d.data.audit.map((a: Json) => <li key={a.id}>{fmtDateTime(a.changed_at)} · {a.op} {a.op === "UPDATE" && diffKeys(a.old_row, a.new_row)}</li>)}
            </ul>
          </details>
        )}
      </div>
    </>
  );
}

type TradeForm = { side: "buy" | "sell" | "set"; date: string; quantity: string; unit_price: string; note: string };

/** FastAPI errors arrive as `409 {"detail":"…"}` */
function errText(e: unknown) {
  const m = e instanceof Error ? e.message : String(e);
  let msg = m;
  try { msg = JSON.parse(m.slice(m.indexOf("{"))).detail ?? m; } catch { /* keep raw message */ }
  const sold = /^Verkauf größer als der Bestand \(([\d.,]+)\)$/.exec(msg);
  if (sold) return t("Verkauf größer als der Bestand ({n})", { n: fmtNum(Number(sold[1])) });
  return t(msg);
}

function diffKeys(o: Json, n: Json) {
  return Object.keys(n).filter((k) => JSON.stringify(o[k]) !== JSON.stringify(n[k]))
    .map((k) => `${k}: ${JSON.stringify(o[k])} → ${JSON.stringify(n[k])}`).join(", ");
}
