import { ResponsiveContainer, Sankey } from "recharts";
import { Json } from "../api";
import { fmtEur } from "../format";
import { t } from "../i18n";

type Kind = "income" | "reserve" | "consumption" | "special" | "business" | "saving" | "rest";
type Node = { name: string; kind: Kind; amount: number; left?: boolean };

const COLOR: Record<Kind, string> = {
  income: "var(--series-1)",
  reserve: "var(--text-3)",
  consumption: "var(--series-2)",
  special: "var(--series-4)",
  business: "var(--text-2)",
  saving: "var(--series-3)",
  rest: "var(--text-3)",
};
const KIND_LABEL: Record<string, string> = {
  consumption: "Konsum", special: "Sonderausgaben", business: "Unternehmen", saving: "Investiert",
};
const MAX_CATS = 8;

/** Sums the per-month category maps and lays them out as income → hub → kind → category. */
function build(months: Json[], kindOf: (name: string) => string | undefined) {
  const inc: Record<string, number> = {};
  const out: Record<string, number> = {};
  for (const m of months) {
    for (const [k, v] of Object.entries(m.income_by_category ?? {})) inc[k] = (inc[k] ?? 0) + (v as number);
    for (const [k, v] of Object.entries(m.by_category ?? {})) out[k] = (out[k] ?? 0) + (v as number);
  }
  const nodes: Node[] = [];
  const links: { source: number; target: number; value: number }[] = [];
  const add = (n: Node) => nodes.push(n) - 1;

  // refunds can make a category net negative: they don't fit a flow chart, so they are left out
  const incomes = Object.entries(inc).filter(([, v]) => v > 0.5).sort((a, b) => b[1] - a[1]);
  const byKind: Record<string, [string, number][]> = {};
  for (const [name, v] of Object.entries(out)) {
    if (v <= 0.5) continue;
    const k = kindOf(name) ?? "consumption";
    (byKind[k] ??= []).push([name, v]);
  }
  const totalIn = incomes.reduce((a, [, v]) => a + v, 0);
  const totalOut = Object.values(byKind).flat().reduce((a, [, v]) => a + v, 0);
  if (totalIn + totalOut < 1) return null;

  const hub = add({ name: t("Einnahmen"), kind: "income", amount: Math.max(totalIn, totalOut) });
  for (const [name, v] of incomes) links.push({ source: add({ name: t(name), kind: "income", amount: v, left: true }), target: hub, value: v });
  if (totalOut > totalIn + 0.5)
    links.push({ source: add({ name: t("Aus Ersparnissen"), kind: "reserve", amount: totalOut - totalIn, left: true }), target: hub, value: totalOut - totalIn });

  for (const k of ["consumption", "special", "business", "saving"] as const) {
    const cats = (byKind[k] ?? []).sort((a, b) => b[1] - a[1]);
    if (!cats.length) continue;
    const sum = cats.reduce((a, [, v]) => a + v, 0);
    const kn = add({ name: t(KIND_LABEL[k]), kind: k, amount: sum });
    links.push({ source: hub, target: kn, value: sum });
    if (cats.length === 1) continue;
    const shown = cats.length > MAX_CATS + 1 ? cats.slice(0, MAX_CATS) : cats;
    const other = cats.slice(shown.length).reduce((a, [, v]) => a + v, 0);
    for (const [name, v] of shown) links.push({ source: kn, target: add({ name: t(name), kind: k, amount: v }), value: v });
    if (other > 0) links.push({ source: kn, target: add({ name: t("Weitere ({n})", { n: cats.length - shown.length }), kind: k, amount: other }), value: other });
  }
  if (totalIn > totalOut + 0.5)
    links.push({ source: hub, target: add({ name: t("Übrig"), kind: "rest", amount: totalIn - totalOut }), value: totalIn - totalOut });

  const rows = Math.max(incomes.length + 1, ...Object.values(byKind).map((c) => Math.min(c.length, MAX_CATS + 1)), 5);
  return { nodes, links, height: Math.max(300, rows * 30 + 40) };
}

function NodeShape({ x, y, width, height, payload }: Json) {
  const n = payload as Node;
  const left = !!n.left;
  const tx = left ? x - 6 : x + width + 6;
  return (
    <g>
      <rect x={x} y={y} width={width} height={Math.max(height, 1)} rx={2} fill={COLOR[n.kind]}>
        <title>{`${n.name}: ${fmtEur(n.amount)}`}</title>
      </rect>
      {height >= 0 && (
        <text x={tx} y={y + height / 2} dy="0.35em" textAnchor={left ? "end" : "start"} className="sankey-label">
          <tspan fontWeight={500}>{n.name}</tspan>
          <tspan dx={6} className="sankey-value">{fmtEur(n.amount)}</tspan>
        </text>
      )}
    </g>
  );
}

function LinkShape({ sourceX, targetX, sourceY, targetY, sourceControlX, targetControlX, linkWidth, payload }: Json) {
  const t = payload.target as Node;
  const s = payload.source as Node;
  const kind = t.kind === "income" ? s.kind : t.kind;
  return (
    <path
      className="sankey-link"
      d={`M${sourceX},${sourceY}C${sourceControlX},${sourceY} ${targetControlX},${targetY} ${targetX},${targetY}`}
      fill="none" stroke={COLOR[kind]} strokeWidth={Math.max(linkWidth, 1)}>
      <title>{`${s.name} → ${t.name}: ${fmtEur(payload.value)}`}</title>
    </path>
  );
}

export function CashflowSankey({ months, kindOf }: { months: Json[]; kindOf: (name: string) => string | undefined }) {
  const d = build(months, kindOf);
  if (!d) return <div className="empty">{t("Keine Buchungen im Zeitraum.")}</div>;
  return (
    <ResponsiveContainer width="100%" height={d.height}>
      <Sankey data={{ nodes: d.nodes, links: d.links }} node={<NodeShape />} link={<LinkShape />}
        nodeWidth={10} nodePadding={14} sort={false} iterations={64}
        margin={{ top: 8, right: 190, bottom: 8, left: 190 }} />
    </ResponsiveContainer>
  );
}
