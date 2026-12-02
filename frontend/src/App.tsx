import { useQuery } from "@tanstack/react-query";
import { NavLink, Route, Routes, useLocation } from "react-router-dom";
import { get } from "./api";
import TimeTravelBar from "./components/TimeTravelBar";
import { fmtDateTime } from "./format";
import { Lang, locale, setLang, t, useLang } from "./i18n";
import Assistant from "./pages/Assistant";
import AssistantSettings from "./pages/AssistantSettings";
import AssetDetail from "./pages/AssetDetail";
import Budget from "./pages/Budget";
import Changes from "./pages/Changes";
import Credit from "./pages/Credit";
import CheckIn from "./pages/CheckIn";
import Dashboard from "./pages/Dashboard";
import Holdings from "./pages/Holdings";
import Prices from "./pages/Prices";
import Projection from "./pages/Projection";
import Tracking from "./pages/Tracking";
import Withdrawal from "./pages/Withdrawal";

const NAV = [
  ["/", "Übersicht"],
  ["/vermoegen", "Vermögen"],
  ["/checkin", "Check-in"],
  ["/ausgaben", "Ausgaben"],
  ["/budget", "Budget"],
  ["/aenderungen", "Änderungen"],
  ["/projektion", "Projektion"],
  ["/entnahme", "Entnahme"],
  ["/kredit", "Kredit"],
  ["/kurse", "Kurse"],
  ["/assistent", "Assistent"],
  ["/einstellungen", "Einstellungen"],
] as const;

function LangSwitch() {
  const lang = useLang();
  return (
    <div className="seg lang-switch" role="group" aria-label="Language">
      {(["de", "en"] as Lang[]).map((l) => (
        <button key={l} className={lang === l ? "on" : ""} aria-pressed={lang === l} onClick={() => setLang(l)}>{l.toUpperCase()}</button>
      ))}
    </div>
  );
}

function Logo() {
  return (
    <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden>
      <rect width="32" height="32" rx="8" fill="var(--accent)" />
      <path d="M8 22l5-6 4 3 7-9" stroke="#fff" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function App() {
  const lang = useLang();
  const loc = useLocation();
  const meta = useQuery({ queryKey: ["meta"], queryFn: () => get("/meta"), refetchInterval: 120_000 });
  const job = meta.data?.last_price_job;
  const search = loc.search;
  const links = NAV.map(([to, label]) => (
    <NavLink key={to} to={to + search} end={to === "/"}>{t(label)}</NavLink>
  ));
  return (
    <div className="app" key={lang}>
      <aside className="sidebar">
        <div className="brand"><Logo /> personal-finance-manager</div>
        <nav className="nav">{links}</nav>
        <div className="foot">
          {job ? <>{t("Kurse")}: {fmtDateTime(job.finished_at || job.started_at)}{job.ok === false ? ` (${t("mit Fehlern")})` : ""}</> : t("Noch keine Kurse")}
          <br />
          {meta.data && <>{meta.data.counts.observations.toLocaleString(locale())} {t("Einträge")} · {meta.data.counts.batches} {t("Änderungen")}</>}
        </div>
        <LangSwitch />
      </aside>
      <div className="main">
        <nav className="mobile-nav">{links}</nav>
        <TimeTravelBar meta={meta.data} />
        <div className="content">
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/vermoegen" element={<Holdings />} />
            <Route path="/vermoegen/:id" element={<AssetDetail />} />
            <Route path="/checkin" element={<CheckIn />} />
            <Route path="/ausgaben" element={<Tracking />} />
            <Route path="/budget" element={<Budget />} />
            <Route path="/aenderungen" element={<Changes />} />
            <Route path="/projektion" element={<Projection />} />
            <Route path="/entnahme" element={<Withdrawal />} />
            <Route path="/kredit" element={<Credit />} />
            <Route path="/kurse" element={<Prices />} />
            <Route path="/assistent" element={<Assistant />} />
            <Route path="/einstellungen" element={<AssistantSettings />} />
          </Routes>
        </div>
      </div>
    </div>
  );
}
