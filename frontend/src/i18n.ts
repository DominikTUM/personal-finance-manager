import { useSyncExternalStore } from "react";
import en from "./locales";

/**
 * Minimal i18n. The source language is German: `t("Übersicht")` returns the German text itself
 * (also the fallback) or its English translation from `locales/en/*.ts`, keyed by the German text.
 * Interpolation: `t("{n} Positionen", { n: 3 })`. Switching the language remounts the app (see App.tsx),
 * so module-level constants must use `lazyLabels` or functions instead of calling `t` at import time.
 */
export type Lang = "de" | "en";

function initial(): Lang {
  try {
    const s = localStorage.getItem("lang");
    if (s === "de" || s === "en") return s;
  } catch { /* storage unavailable */ }
  return typeof navigator !== "undefined" && navigator.language?.toLowerCase().startsWith("de") ? "de" : "en";
}

let lang: Lang = initial();
const listeners = new Set<() => void>();
if (typeof document !== "undefined") document.documentElement.lang = lang;

export const getLang = () => lang;
export const setLang = (l: Lang) => {
  if (l === lang) return;
  lang = l;
  try { localStorage.setItem("lang", l); } catch { /* ignore */ }
  document.documentElement.lang = l;
  listeners.forEach((f) => f());
};
export const useLang = () => useSyncExternalStore((f) => { listeners.add(f); return () => listeners.delete(f); }, getLang);

/** BCP-47 locale for Intl / toLocale*String */
export const locale = () => (lang === "de" ? "de-DE" : "en-GB");

type Vars = Record<string, string | number>;
const fill = (s: string, vars?: Vars) => (vars ? s.replace(/\{(\w+)\}/g, (_, k) => (k in vars ? String(vars[k]) : `{${k}}`)) : s);

export function t(de: string, vars?: Vars): string {
  return fill(lang === "en" ? (en[de] ?? de) : de, vars);
}

/** Record whose values are translated when read (for module-level label tables). */
export function lazyLabels<T extends Record<string, string>>(rec: T): T {
  return new Proxy(rec, { get: (o, k) => (typeof k === "string" && k in o ? t(o[k]) : (o as never)[k]) });
}

/**
 * Texts that the backend stores or returns in German (batch labels, entry notes, error messages, setting labels):
 * known phrases come from the dictionary, the generated patterns below are translated structurally.
 */
const PATTERNS: [RegExp, (m: RegExpMatchArray) => string][] = [
  [/^Neu: (.+)$/s, (m) => `New: ${m[1]}`],
  [/^(Kauf|Verkauf|Bestand): ([+-]?[\d.,]+) (.+?) (.+)$/s, (m) => `${t(m[1])}: ${m[2]} ${/^St(ü|ue)ck$/.test(m[3]) ? "units" : m[3]} ${m[4]}`],
  [/^(Kauf|Verkauf|Bestand) ([+-]?[\d.,]+)(?: · (.*))?$/s, (m) => `${t(m[1])} ${m[2]}${m[3] ? ` · ${m[3]}` : ""}`],
  [/^Geschlossen: (.+)$/s, (m) => `Closed: ${m[1]}`],
  [/^Gelöscht: (.+)$/s, (m) => `Deleted: ${m[1]}`],
  [/^Korrektur von #(\d+)$/, (m) => `Correction of #${m[1]}`],
  [/^entfernt #(\d+)$/, (m) => `removed #${m[1]}`],
  [/^Check-in (\d{2})\.(\d{2})\.(\d{4})$/, (m) => `Check-in ${m[3]}-${m[2]}-${m[1]}`],
  [/^Budget (.+?): (.+)$/s, (m) => `Budget ${tData(m[1])}: ${m[2]}`],
];
export function tData(s: string | null | undefined): string {
  if (s === null || s === undefined || lang === "de") return s ?? "";
  if (en[s] !== undefined) return en[s];
  for (const [re, f] of PATTERNS) {
    const m = s.match(re);
    if (m) return f(m);
  }
  return s;
}
