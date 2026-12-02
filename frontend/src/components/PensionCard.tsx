import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { get, Json, send } from "../api";
import { fmtEur, fmtNum, fmtPct, numText, parseNum } from "../format";
import { t } from "../i18n";

type Kind = "pct" | "num";
const GROUPS: [string, [string, string, Kind][]][] = [
  ["Gesetzliche Rente", [
    ["pension_points", "Rentenpunkte heute", "num"],
    ["pension_points_per_year", "Punkte pro Arbeitsjahr", "num"],
    ["pension_point_value", "€ pro Punkt / Monat", "num"],
    ["retirement_age", "Rentenbeginn", "num"],
  ]],
  ["bAV (Mischfonds)", [
    ["bav_equity_share", "Aktienanteil", "pct"],
    ["bav_costs", "Kosten p.a.", "pct"],
    ["bav_rate_per_10k", "€ Rente pro 10.000 €", "num"],
    ["bav_min_age", "frühestens ab", "num"],
    ["bav_indexation", "Rentenanpassung p.a.", "pct"],
  ]],
  ["Altersvorsorgedepot", [
    ["avd_monthly_me", "Beitrag ich € / Monat", "num"],
    ["avd_monthly_spouse", "Beitrag Partnerin € / Monat", "num"],
    ["spouse_birth_year", "Geburtsjahr Partnerin", "num"],
    ["avd_start_year", "erste Einzahlung (Jahr)", "num"],
    ["avd_equity_share", "Aktienanteil", "pct"],
    ["avd_costs", "Kosten p.a.", "pct"],
    ["avd_payout_age", "Auszahlung ab", "num"],
    ["avd_payout_until", "Auszahlplan bis", "num"],
    ["avd_tax", "Steuer auf Auszahlung", "pct"],
  ]],
];

function Field({ k, label, kind, value, onSave }: { k: string; label: string; kind: Kind; value: number | null; onSave: (k: string, v: number) => void }) {
  const shown = value === undefined || value === null ? "" : kind === "pct" ? numText(+(value * 100).toFixed(2)) : numText(value);
  const [d, setD] = useState<string | null>(null);
  return (
    <label className="field">{t(label)}{kind === "pct" ? " %" : ""}
      <input className="num-in" style={{ width: 100 }} value={d ?? shown} onChange={(e) => setD(e.target.value)}
        onBlur={() => {
          if (d === null) return;
          const v = parseNum(d) / (kind === "pct" ? 100 : 1);
          if (d.trim() !== "" && Number.isFinite(v)) onSave(k, v);
          setD(null);
        }} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} />
    </label>
  );
}

const range = (p?: Json | null) => (p ? `${fmtEur(p.p10)} – ${fmtEur(p.p90)}` : "—");
const age = (a: number | undefined) => (a === undefined ? "…" : numText(Math.round(a * 100) / 100));

function Big({ v }: { v?: number | null }) {
  return <div style={{ fontSize: 22, fontWeight: 650 }}>{v === null || v === undefined ? "—" : fmtEur(v)} <span className="small muted">{t("/ Monat")}</span></div>;
}

/** Statutory pension, bAV and Altersvorsorgedepot for a given FIRE age (info comes from the simulation endpoint). */
export default function PensionCard({ info, fireAge }: { info?: Json; fireAge?: number }) {
  const qc = useQueryClient();
  const meta = useQuery<Json>({ queryKey: ["meta"], queryFn: () => get("/meta") });
  const [edit, setEdit] = useState(false);
  const save = useMutation({
    mutationFn: ({ k, v }: { k: string; v: number }) => send("PUT", `/settings/${k}`, { value: v }),
    onSuccess: () => ["mc", "withdrawal", "withdrawal-base", "meta", "projection"].forEach((k) => qc.invalidateQueries({ queryKey: [k] })),
  });
  const st = meta.data?.settings ?? {};
  const avd: Json[] = info?.avd ?? [];
  const avdTotal = avd.reduce((s, p) => s + (p.monthly_net?.p50 ?? 0), 0);
  return (
    <div className="card">
      <div className="card-head">
        <h2 style={{ margin: 0 }}>{t("Rente bei FIRE mit {age}", { age: fireAge !== undefined ? Math.round(fireAge) : "…" })}</h2>
        <button className="ghost small" onClick={() => setEdit(!edit)}>{edit ? t("Fertig") : t("Annahmen")}</button>
      </div>
      {info && (
        <div className="grid g3" style={{ gap: 16 }}>
          <div>
            <div className="small muted">{t("Gesetzliche Rente ab {age}", { age: age(info.statutory_age) })}</div>
            <Big v={info.statutory_monthly} />
            <div className="small muted">
              {t("{now} Punkte heute + {year} / Jahr bis FIRE", { now: fmtNum(Math.round(info.points_now * 100) / 100), year: fmtNum(info.points_per_year) })}
              {" "}= <strong>{t("{n} Punkte", { n: fmtNum(Math.round(info.points_at_fire * 10) / 10) })}</strong> × {fmtEur(info.point_value, 2)}
            </div>
          </div>
          <div>
            <div className="small muted">{t("bAV-Rente ab {age} (Median)", { age: age(info.bav_start_age) })}</div>
            <Big v={info.bav_monthly?.p50} />
            <div className="small muted">
              {t("80 %-Spanne {range}. {now} heute + {contrib} / Monat bis FIRE → Kapital {cap}.", {
                range: range(info.bav_monthly), now: fmtEur(info.bav_capital_now), contrib: fmtEur(info.bav_contribution), cap: range(info.bav_capital) })}
              {" "}{t("Mischfonds {eq} Aktien, erwartet {ret} p.a. nach {costs} Kosten.", { eq: fmtPct(info.bav_equity_share), ret: fmtPct(info.bav_expected_return), costs: fmtPct(info.bav_costs) })}
            </div>
          </div>
          <div>
            <div className="small muted">{t("Altersvorsorgedepot ab {from} bis {to} (Median, netto)", { from: age(st.avd_payout_age ?? 65), to: age(st.avd_payout_until ?? 85) })}</div>
            <Big v={avd.length ? avdTotal : null} />
            {avd.map((p) => (
              <div className="small muted" key={p.key}>
                <strong>{t(p.label)}</strong>{" "}
                {t("(Jg. {by}, ab {year}): {m} / Monat + {z} Zulage / Jahr → Kapital {cap}, Auszahlung {pay}", {
                  by: p.birth_year, year: p.payout_year, m: fmtEur(p.monthly), z: fmtEur(p.zulage_year), cap: range(p.capital_at_payout), pay: range(p.monthly_net) })}
              </div>
            ))}
            <div className="small muted">
              {t("Ab {year}, {eq} Aktien, erwartet {ret} p.a. nach Kosten, Auszahlungen mit {tax} versteuert.", {
                year: info.avd_start_year, eq: fmtPct(info.avd_equity_share), ret: fmtPct(info.avd_expected_return), tax: fmtPct(info.avd_tax) })}
            </div>
          </div>
        </div>
      )}
      {edit && GROUPS.map(([title, fields]) => (
        <div key={title} style={{ marginTop: 14 }}>
          <div className="small" style={{ fontWeight: 600, marginBottom: 6 }}>{t(title)}</div>
          <div className="row" style={{ rowGap: 10 }}>
            {fields.map(([k, label, kind]) => <Field key={k} k={k} label={label} kind={kind} value={st[k]} onSave={(kk, v) => save.mutate({ k: kk, v })} />)}
          </div>
        </div>
      ))}
      <p className="small muted" style={{ marginBottom: 0, marginTop: 10 }}>
        {t("Heutige Kaufkraft. bAV und Altersvorsorgedepot sind gesperrt: nicht im Depot simuliert, aber in jedem Pfad mit denselben Marktschwankungen wie das Depot (Anleiheteil über die risikoarme Klasse angenähert). Beiträge gehen von der Depot-Sparrate ab. Gesetzliche Rente und bAV netto angesetzt; Steuererstattung aus der Günstigerprüfung und 30 %-Einmalentnahme nicht berücksichtigt.")}
      </p>
    </div>
  );
}
