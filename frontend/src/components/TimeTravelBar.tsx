import { Json } from "../api";
import { addDays, daysBetween, fmtDate, isoToday } from "../format";
import { t } from "../i18n";
import { useTT } from "../timetravel";

/** Sticky bar: pick the date to look at (slider over the full history) and,
 *  optionally, the "Wissensstand" - only data recorded up to that day. */
export default function TimeTravelBar({ meta }: { meta?: Json }) {
  const { asOf, setAsOf, knownAt, setKnownAt, isLive, reset } = useTT();
  const first: string = meta?.first_date || addDays(isoToday(), -365);
  const today = isoToday();
  const span = Math.max(daysBetween(first, today), 1);
  const pos = Math.min(Math.max(daysBetween(first, asOf), 0), span);
  const snaps: string[] = meta?.snapshot_dates || [];

  const jump = (dir: -1 | 1) => {
    const sorted = [...snaps].sort();
    const next = dir < 0 ? [...sorted].reverse().find((d) => d < asOf) : sorted.find((d) => d > asOf);
    if (next) setAsOf(next > today ? today : next);
  };

  return (
    <div className={"ttbar" + (isLive ? "" : " travel")}>
      <div className="row" style={{ gap: 8 }}>
        <span className="label">{t("Stand")}</span>
        <input type="date" value={asOf} min={first} max={today} onChange={(e) => e.target.value && setAsOf(e.target.value)} aria-label={t("Stichtag")} />
      </div>
      <div className="slider">
        <input
          type="range" min={0} max={span} value={pos} aria-label={t("Zeitreise")}
          onChange={(e) => setAsOf(addDays(first, Number(e.target.value)))}
        />
        <div className="ticks" aria-hidden>
          {snaps.map((d) => (
            <span key={d} style={{ left: `${(daysBetween(first, d) / span) * 100}%` }} title={fmtDate(d)} />
          ))}
        </div>
      </div>
      <div className="row" style={{ gap: 4 }}>
        <button className="ghost" onClick={() => jump(-1)} title={t("Vorheriger Snapshot")}>‹ {t("Snapshot")}</button>
        <button className="ghost" onClick={() => jump(1)} title={t("Nächster Snapshot")}>{t("Snapshot")} ›</button>
      </div>
      <details>
        <summary className="muted small">{knownAt ? `${t("Wissensstand")} ${fmtDate(knownAt)}` : t("Wissensstand")}</summary>
        <div className="row" style={{ marginTop: 6 }}>
          <input type="date" value={knownAt ?? ""} max={today} onChange={(e) => setKnownAt(e.target.value || null)} />
          <span className="small muted" style={{ maxWidth: 260 }}>{t("Zeigt nur, was bis zu diesem Tag erfasst war – inkl. später korrigierter Werte.")}</span>
        </div>
      </details>
      {!isLive && (
        <>
          <span className="badge">{t("Zeitreise")} · {fmtDate(asOf)}</span>
          <button onClick={reset}>{t("Heute")}</button>
        </>
      )}
    </div>
  );
}
