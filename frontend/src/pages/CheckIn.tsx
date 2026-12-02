import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { get, Holding, send } from "../api";
import { CATEGORY_LABELS, CATEGORY_ORDER, CURRENCIES, daysBetween, fmtDate, fmtEur, fmtMoney, fmtSigned, isoToday, numText, parseAmount, parseNum } from "../format";
import { t } from "../i18n";
import { PriceSource } from "./Holdings";

type Edit = { quantity?: string; value?: string; unit_price?: string };
type Change = { h: Holding; item: { asset_id: number; quantity?: number; unit_price?: number; value?: number; currency?: string }; delta: number };

/** typed number in the notation of the current language (see parseNum) */
const parse = (s: string | undefined) => {
  if (s === undefined || s.trim() === "") return undefined;
  const n = parseNum(s);
  return Number.isFinite(n) ? n : undefined;
};
/** IDR has no decimals: dots and commas are thousands separators */
const parseIdr = (s: string | undefined) => {
  if (s === undefined || s.trim() === "") return undefined;
  const n = parseAmount(s, "IDR");
  return Number.isFinite(n) ? n : undefined;
};
const show = (n: number | null | undefined) => (n === null || n === undefined ? "" : numText(n, 8));

export default function CheckIn() {
  const qc = useQueryClient();
  const [date, setDate] = useState(isoToday());
  const [edits, setEdits] = useState<Record<number, Edit>>({});
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [showPrice, setShowPrice] = useState(false);
  const [adding, setAdding] = useState(false);
  const [showEmpty, setShowEmpty] = useState(false);
  const idr = useQuery({ queryKey: ["fx", "IDR", date], queryFn: () => get("/fx", { currency: "IDR", on: date }), staleTime: 3600_000, retry: 1 });
  /** balance of a foreign-currency holding in its own currency (converted if it has no entry in it yet) */
  const native = (h: Holding) => (h.orig_currency === h.currency ? h.orig_amount ?? null
    : idr.data ? h.value * idr.data.per_eur : null);
  const data = useQuery<{ holdings: Holding[] }>({ queryKey: ["checkin-holdings", date], queryFn: () => get("/holdings", { on: date, include_closed: true }) });

  const rows = useMemo(() => (data.data?.holdings ?? []).filter((h) =>
    !h.archived && (Math.abs(h.value) > 0.004 || (h.quantity ?? 0) !== 0 || (showEmpty && daysBetween(h.observed, date) < 120))
    || edits[h.asset_id] !== undefined), [data.data, date, showEmpty, edits]);

  const changed: Change[] = rows.flatMap((h): Change[] => {
    const e = edits[h.asset_id];
    if (!e) return [];
    const q = parse(e.quantity), v = parse(e.value), p = parse(e.unit_price);
    if (h.instrument_id) {
      if ((q === undefined || q === h.quantity) && p === undefined) return [];
      const qq = q ?? h.quantity ?? 0;
      const newVal = qq * (p ?? h.price ?? 0);
      return [{ h, item: { asset_id: h.asset_id, quantity: qq, unit_price: p }, delta: newVal - h.value }];
    }
    if (h.currency !== "EUR") {
      const vi = parseIdr(e.value);
      const rate = h.orig_currency === h.currency && h.fx_rate ? h.fx_rate : idr.data?.per_eur;
      if (vi === undefined || !rate || (native(h) !== null && Math.abs(vi - native(h)!) < 0.5)) return [];
      return [{ h, item: { asset_id: h.asset_id, value: vi, currency: h.currency }, delta: vi / rate - h.value }];
    }
    if (v === undefined || Math.abs(v - h.value) < 0.005) return [];
    return [{ h, item: { asset_id: h.asset_id, value: v }, delta: v - h.value }];
  });
  const totalDelta = changed.reduce((a, c) => a + (c.h.include_in_networth ? c.delta : 0), 0);

  const save = useMutation({
    mutationFn: () => send("POST", "/checkin", { valid_date: date, note: note || undefined, items: changed.map((c) => c.item) }),
    onSuccess: (r: { written: number }) => {
      setMsg(t("{n} Werte gespeichert", { n: r.written })); setEdits({}); setNote("");
      qc.invalidateQueries(); setTimeout(() => setMsg(null), 3000);
    },
  });

  const set = (id: number, patch: Edit) => setEdits((s) => ({ ...s, [id]: { ...s[id], ...patch } }));
  const groups = CATEGORY_ORDER.map((c) => ({ c, rows: rows.filter((r) => r.category === c) })).filter((g) => g.rows.length);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Check-in</h1>
          <p>{t("Aktuelle Stände eintragen. Nur geänderte Werte werden gespeichert – mit Datum und Zeitstempel.")}</p>
        </div>
        <button onClick={() => setAdding(!adding)}>{t("+ Neue Position")}</button>
      </div>
      {adding && <NewAsset date={date} onDone={() => { setAdding(false); qc.invalidateQueries(); }} />}

      <div className="card" style={{ marginBottom: 16, position: "sticky", top: 62, zIndex: 5 }}>
        <div className="row" style={{ justifyContent: "space-between" }}>
          <div className="row">
            <label className="field">{t("Stichtag")}<input type="date" value={date} max={isoToday()} onChange={(e) => setDate(e.target.value)} /></label>
            <label className="field" style={{ minWidth: 260 }}>{t("Notiz")}<input value={note} placeholder={t("z. B. Monatsabschluss November")} onChange={(e) => setNote(e.target.value)} /></label>
            <label className="check" style={{ marginTop: 16 }}><input type="checkbox" checked={showPrice} onChange={(e) => setShowPrice(e.target.checked)} /> {t("Kurse manuell überschreiben")}</label>
            <label className="check" style={{ marginTop: 16 }}><input type="checkbox" checked={showEmpty} onChange={(e) => setShowEmpty(e.target.checked)} /> {t("Leere Konten zeigen")}</label>
          </div>
          <div className="row">
            <span className="muted">{t("{n} Änderungen", { n: changed.length })} · {t("Net Worth")} <strong className={totalDelta >= 0 ? "pos" : "neg"}>{fmtSigned(totalDelta)}</strong></span>
            <button className="primary" disabled={!changed.length || save.isPending} onClick={() => save.mutate()}>{t("Speichern")}</button>
          </div>
        </div>
      </div>

      <div className="card table-wrap" style={{ padding: 0 }}>
        <table>
          <thead><tr><th>{t("Position")}</th><th>{t("Zuletzt")}</th><th className="num">{t("Aktuell")}</th><th className="num">{t("Neu")}</th>{showPrice && <th className="num">{t("Kurs")}</th>}<th className="num">Δ</th></tr></thead>
          <tbody>
            {groups.map((g) => [
              <tr className="group" key={g.c}><td colSpan={showPrice ? 6 : 5}>{CATEGORY_LABELS[g.c]}</td></tr>,
              ...g.rows.map((h) => {
                const e = edits[h.asset_id] ?? {};
                const c = changed.find((x) => x.h.asset_id === h.asset_id);
                return (
                  <tr key={h.asset_id}>
                    <td>{h.name}{h.institution && !h.name.includes(h.institution) && <span className="muted small"> · {h.institution}</span>}</td>
                    <td className={"small " + (daysBetween(h.observed, date) > 60 ? "neg" : "muted")}>{fmtDate(h.observed)}</td>
                    <td className="num">{h.instrument_id ? <>{show(h.quantity)} × {fmtEur(h.price, 2)} <PriceSource h={h} /></>
                      : h.currency !== "EUR" ? <>{fmtMoney(native(h), h.currency)}<div className="small muted">≈ {fmtEur(h.value, 2)}</div></>
                      : fmtEur(h.value, 2)}</td>
                    <td className="num">
                      {h.instrument_id ? (
                        <input className={"num-in" + (c ? " changed" : "")} inputMode="decimal" placeholder={show(h.quantity)}
                          value={e.quantity ?? ""} onChange={(ev) => set(h.asset_id, { quantity: ev.target.value })} aria-label={t("Menge {name}", { name: h.name })} />
                      ) : (
                        <span style={{ whiteSpace: "nowrap" }}>
                          <input className={"num-in" + (c ? " changed" : "")} inputMode="decimal"
                            placeholder={h.currency !== "EUR" ? (native(h) === null ? "" : String(Math.round(native(h)!))) : show(h.value)}
                            value={e.value ?? ""} onChange={(ev) => set(h.asset_id, { value: ev.target.value })} aria-label={t("Wert {name}", { name: h.name })} />
                          {h.currency !== "EUR" && <span className="small muted"> {h.currency}</span>}
                        </span>
                      )}
                    </td>
                    {showPrice && <td className="num">{h.instrument_id && (
                      <input className="num-in" inputMode="decimal" placeholder={show(h.price)} value={e.unit_price ?? ""}
                        onChange={(ev) => set(h.asset_id, { unit_price: ev.target.value })} aria-label={t("Kurs {name}", { name: h.name })} />)}</td>}
                    <td className={"num " + (c ? (c.delta >= 0 ? "pos" : "neg") : "muted")}>{c ? fmtSigned(c.delta) : ""}</td>
                  </tr>
                );
              }),
            ])}
          </tbody>
        </table>
      </div>
      {msg && <div className="toast">{msg}</div>}
    </>
  );
}

function NewAsset({ date, onDone }: { date: string; onDone: () => void }) {
  const [f, setF] = useState<Record<string, string>>({ category: "cash" });
  const isInst = ["stock", "fund", "crypto", "bond", "metal"].includes(f.category);
  const create = useMutation({
    mutationFn: () => send("POST", "/assets", {
      name: f.name, category: f.category, institution: f.institution || null, liquidity: f.liquidity || null,
      unit: isInst ? (f.unit || "Stück") : null, valid_date: date,
      instrument_name: isInst ? f.name : null, instrument_symbol: isInst ? f.symbol || null : null,
      quantity: isInst ? parse(f.quantity) ?? null : null, unit_price: isInst ? parse(f.unit_price) ?? null : null,
      value: !isInst ? ((f.currency ?? "EUR") === "IDR" ? parseIdr(f.value) : parse(f.value)) ?? null : null,
      currency: isInst ? "EUR" : f.currency ?? "EUR",
      include_in_networth: f.exclude !== "1",
    }),
    onSuccess: onDone,
  });
  const inp = (k: string, label: string, ph = "") => (
    <label className="field">{label}<input value={f[k] ?? ""} placeholder={ph} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>
  );
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <h2>{t("Neue Position")}</h2>
      <div className="row">
        {inp("name", t("Name"))}
        <label className="field">{t("Kategorie")}
          <select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
            {Object.entries(CATEGORY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        {inp("institution", t("Bank/Depot"))}
        {isInst ? <>{inp("quantity", t("Menge"))}{inp("unit_price", t("Kurs €"))}{inp("symbol", t("Yahoo-Symbol"), t("z. B. VWCE.DE"))}</> : <>{inp("value", t("Wert {cur}", { cur: (f.currency ?? "EUR") === "EUR" ? "€" : f.currency }), f.category === "liability" ? t("negativ, z. B. -500") : "")}
          <label className="field">{t("Währung")}
            <select value={f.currency ?? "EUR"} onChange={(e) => setF({ ...f, currency: e.target.value })}>
              {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label></>}
      </div>
      <div className="row" style={{ marginTop: 12 }}>
        <button className="primary" disabled={!f.name || create.isPending} onClick={() => create.mutate()}>{t("Anlegen")}</button>
        <span className="small muted">{t("Erfasst zum {date}. Mit Symbol werden Kurse automatisch täglich geladen.", { date: fmtDate(date) })}</span>
      </div>
    </div>
  );
}
