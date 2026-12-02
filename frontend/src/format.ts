const eur0 = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
const eur2 = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const num = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 6 });
const pct = new Intl.NumberFormat("de-DE", { style: "percent", maximumFractionDigits: 1 });
const compact = new Intl.NumberFormat("de-DE", { notation: "compact", maximumFractionDigits: 1 });

export const fmtEur = (v: number | null | undefined, decimals = 0) =>
  v === null || v === undefined || Number.isNaN(v) ? "—" : (decimals ? eur2 : eur0).format(v);
export const fmtSigned = (v: number | null | undefined, decimals = 0) =>
  v === null || v === undefined ? "—" : (v > 0 ? "+" : v < 0 ? "−" : "±") + fmtEur(Math.abs(v), decimals);
export const fmtNum = (v: number | null | undefined) => (v === null || v === undefined ? "—" : num.format(v));
export const fmtPct = (v: number | null | undefined) => (v === null || v === undefined ? "—" : pct.format(v));
export const fmtCompact = (v: number) => compact.format(v);

export const fmtDate = (s: string | null | undefined) => {
  if (!s) return "—";
  const d = new Date(s.length === 10 ? s + "T12:00:00" : s);
  return d.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
};
export const fmtDateTime = (s: string | null | undefined) => {
  if (!s) return "—";
  return new Date(s).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
};
export const fmtMonth = (s: string) =>
  new Date(s + "T12:00:00").toLocaleDateString("de-DE", { month: "short", year: "2-digit" });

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

export const CATEGORY_LABELS: Record<string, string> = {
  cash: "Cash & Konten", stock: "Aktien", fund: "Fonds/ETFs", crypto: "Krypto", bond: "Anleihen",
  metal: "Edelmetalle", vehicle: "Fahrzeuge", item: "Sachwerte", pension: "bAV / Altersvorsorge", avd: "Altersvorsorgedepot",
  deposit: "Kaution", other: "Sonstiges", liability: "Schulden",
};
export const CATEGORY_ORDER = ["cash", "deposit", "fund", "stock", "bond", "crypto", "metal", "item", "vehicle", "pension", "avd", "other", "liability"];
export const KIND_LABELS: Record<string, string> = {
  income: "Einnahmen", fixed: "Fixe Ausgaben", variable: "Variable Ausgaben", reserve: "Rückstellungen", saving: "Sparen & Investieren",
};

// ---- foreign-currency entry (amounts are converted to EUR when saved)
export const CURRENCIES = ["EUR", "IDR"] as const;
const idr0 = new Intl.NumberFormat("de-DE", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
export const fmtMoney = (v: number | null | undefined, cur: string, decimals = 0) =>
  v === null || v === undefined || Number.isNaN(v) ? "—" : cur === "IDR" ? idr0.format(v) : fmtEur(v, decimals);
/** Parse a typed amount: IDR has no decimals, so dots/commas/spaces are thousands separators. */
export const parseAmount = (s: string, cur: string) => {
  const t = String(s).trim().replace(/\s/g, "");
  if (cur === "IDR") return Number(t.replace(/[.,]/g, ""));
  return Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t);   // "1.234,50" or "12.5"
};
/** Amount as text for an input field in the given currency. */
export const amountText = (v: number, cur: string) =>
  cur === "IDR" ? String(Math.round(v)) : v.toFixed(2).replace(".", ",");
