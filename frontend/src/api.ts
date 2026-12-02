export type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

function qs(params: Record<string, unknown>) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : "";
}

export async function get<T = Json>(path: string, params: Record<string, unknown> = {}): Promise<T> {
  const r = await fetch(`/api${path}${qs(params)}`);
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
  return r.json();
}

export async function send<T = Json>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(`/api${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
  return r.json();
}

export interface Holding {
  asset_id: number;
  name: string;
  category: string;
  institution: string | null;
  unit: string | null;
  liquidity: string | null;
  group_label: string | null;
  include_in_networth: boolean;
  archived: boolean;
  instrument_id: number | null;
  symbol: string | null;
  quantity: number | null;
  price: number | null;
  price_source: "manual" | "market" | null;
  price_date: string | null;
  value: number;
  observed: string;
  stale_days: number;
  currency: string;                 // asset currency (EUR / IDR); non-EUR balances are revalued daily
  orig_amount?: number;             // balance in that currency
  orig_currency?: string;
  fx_rate?: number;                 // rate (units per EUR) used for `value`
}

export interface Summary {
  date: string;
  net_worth: number;
  assets: number;
  liabilities: number;
  excluded: number;
  by_category: Record<string, number>;
  by_liquidity: Record<string, number>;
  last_snapshot: string | null;
  days_since_snapshot: number | null;
  compare?: Record<string, { date: string; net_worth: number }>;
}

/** Current rate (units per EUR) for a foreign currency, e.g. IDR. */
export async function fxRate(currency = "IDR"): Promise<{ currency: string; per_eur: number; date: string; stale: boolean }> {
  return get("/fx", { currency });
}
