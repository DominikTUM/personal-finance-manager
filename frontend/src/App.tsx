import { useQuery } from "@tanstack/react-query";
import { NavLink, Route, Routes, useLocation } from "react-router-dom";
import { get } from "./api";
import TimeTravelBar from "./components/TimeTravelBar";
import { fmtDateTime } from "./format";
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
] as const;

function Logo() {
  return (
    <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden>
      <rect width="32" height="32" rx="8" fill="var(--accent)" />
      <path d="M8 22l5-6 4 3 7-9" stroke="#fff" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function App() {
  const loc = useLocation();
  const meta = useQuery({ queryKey: ["meta"], queryFn: () => get("/meta"), refetchInterval: 120_000 });
  const job = meta.data?.last_price_job;
  const search = loc.search;
  const links = NAV.map(([to, label]) => (
    <NavLink key={to} to={to + search} end={to === "/"}>{label}</NavLink>
  ));
  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand"><Logo /> Finanzen</div>
        <nav className="nav">{links}</nav>
        <div className="foot">
          {job ? <>Kurse: {fmtDateTime(job.finished_at || job.started_at)}{job.ok === false ? " (mit Fehlern)" : ""}</> : "Noch keine Kurse"}
          <br />
          {meta.data && <>{meta.data.counts.observations.toLocaleString("de-DE")} Einträge · {meta.data.counts.batches} Änderungen</>}
        </div>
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
          </Routes>
        </div>
      </div>
    </div>
  );
}
