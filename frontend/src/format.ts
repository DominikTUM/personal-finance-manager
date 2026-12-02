import { getLang, lazyLabels, locale } from "./i18n";

const cache = new Map<string, Intl.NumberFormat>();
const nf = (key: string, opts: Intl.NumberFormatOptions) => {
  const k = locale() + key;
  let f = cache.get(k);
  if (!f) cache.set(k, (f = new Intl.NumberFormat(locale(), opts)));
  return f;
};
const eur0 = () => nf("eur0", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
const eur2 = () => nf("eur2", { style: "currency", currency: "EUR", minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const fmtEur = (v: number | null | undefined, decimals = 0) =>
  v === null || v === undefined || Number.isNaN(v) ? "—" : (decimals ? eur2() : eur0()).format(v);
export const fmtSigned = (v: number | null | undefined, decimals = 0) =>
  v === null || v === undefined ? "—" : (v > 0 ? "+" : v < 0 ? "−" : "±") + fmtEur(Math.abs(v), decimals);
export const fmtNum = (v: number | null | undefined) => (v === null || v === undefined ? "—" : nf("num", { maximumFractionDigits: 6 }).format(v));
export const fmtPct = (v: number | null | undefined) => (v === null || v === undefined ? "—" : nf("pct", { style: "percent", maximumFractionDigits: 1 }).format(v));
export const fmtCompact = (v: number) => nf("compact", { notation: "compact", maximumFractionDigits: 1 }).format(v);

export const fmtDate = (s: string | null | undefined) => {
  if (!s) return "—";
  const d = new Date(s.length === 10 ? s + "T12:00:00" : s);
  return d.toLocaleDateString(locale(), { day: "2-digit", month: "2-digit", year: "numeric" });
};
export const fmtDateTime = (s: string | null | undefined) => {
  if (!s) return "—";
  return new Date(s).toLocaleString(locale(), { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
};
export const fmtMonth = (s: string) =>
  new Date(s + "T12:00:00").toLocaleDateString(locale(), { month: "short", year: "2-digit" });

export const isoToday = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
export const addDays = (iso: string, days: number) => {
  const d = new Date(iso + "T12:00:00");
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
};
export const daysBetween = (a: string, b: string) =>
  Math.round((new Date(b + "T12:00:00").getTime() - new Date(a + "T12:00:00").getTime()) / 86400000);

export const CATEGORY_LABELS: Record<string, string> = lazyLabels({
  cash: "Cash & Konten", stock: "Aktien", fund: "Fonds/ETFs", crypto: "Krypto", bond: "Anleihen",
  metal: "Edelmetalle", vehicle: "Fahrzeuge", item: "Sachwerte", pension: "bAV / Altersvorsorge", avd: "Altersvorsorgedepot",
  deposit: "Kaution", other: "Sonstiges", liability: "Schulden",
});
export const CATEGORY_ORDER = ["cash", "deposit", "fund", "stock", "bond", "crypto", "metal", "item", "vehicle", "pension", "avd", "other", "liability"];
export const KIND_LABELS: Record<string, string> = lazyLabels({
  income: "Einnahmen", fixed: "Fixe Ausgaben", variable: "Variable Ausgaben", reserve: "Rückstellungen", saving: "Sparen & Investieren",
});

// ---- typed numbers: the decimal separator follows the language
/**
 * Parse a typed number. German: "1.234,56" or "12.5" (a dot without a comma is a decimal point).
 * English: "1,234.56", "12.5"; a lone comma is a thousands separator only in the form 1,234 / 1,234,567,
 * otherwise a decimal comma ("1,5"). Returns NaN for empty or invalid input.
 */
export function parseNum(s: string | null | undefined): number {
  if (s === null || s === undefined) return NaN;
  const x = String(s).trim().replace(/[\s€]|Rp/g, "");
  if (!x) return NaN;
  if (getLang() === "de") return Number(x.includes(",") ? x.replace(/\./g, "").replace(",", ".") : x);
  if (x.includes(".")) return Number(x.replace(/,/g, ""));
  if (x.includes(",")) return Number(/^-?\d{1,3}(,\d{3})+$/.test(x) ? x.replace(/,/g, "") : x.replace(",", "."));
  return Number(x);
}
/** Whole-number fields (euro amounts, balances): the thousands separator of the language may be typed ("100.000" / "100,000"). */
export const parseGrouped = (s: string | null | undefined) =>
  s === null || s === undefined ? NaN : getLang() === "de"
    ? Number(String(s).trim().replace(/[\s€]/g, "").replace(/\./g, "").replace(",", "."))
    : parseNum(s);
/** A number as text for an input field (no thousands separators, decimal separator of the language). */
export const numText = (v: number, maxDigits = 6) =>
  v.toLocaleString(locale(), { maximumFractionDigits: maxDigits, useGrouping: false });

// ---- foreign-currency entry (amounts are converted to EUR when saved)
export const CURRENCIES = ["EUR", "IDR"] as const;
const idr0 = () => nf("idr0", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
export const fmtMoney = (v: number | null | undefined, cur: string, decimals = 0) =>
  v === null || v === undefined || Number.isNaN(v) ? "—" : cur === "IDR" ? idr0().format(v) : fmtEur(v, decimals);
/** Parse a typed amount: IDR has no decimals, so dots/commas/spaces are thousands separators. */
export const parseAmount = (s: string, cur: string) => {
  if (cur === "IDR") return Number(String(s).trim().replace(/[\s.,]|Rp/g, ""));
  return parseNum(s);
};
/** Amount as text for an input field in the given currency. */
export const amountText = (v: number, cur: string) =>
  cur === "IDR" ? String(Math.round(v)) : v.toLocaleString(locale(), { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false });
