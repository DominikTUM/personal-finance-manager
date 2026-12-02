// Checks the German -> English dictionary against the t("…") calls in src/.
//   npm run check:i18n          errors: t() keys without English text, placeholder mismatches
//                               warnings: German-looking text that is not wrapped in t()
import { build } from "esbuild";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const SRC = new URL("../src/", import.meta.url).pathname;
const out = await build({ entryPoints: [SRC + "locales/index.ts"], bundle: true, write: false, format: "esm", platform: "node", logLevel: "silent" });
const dict = (await import("data:text/javascript;base64," + Buffer.from(out.outputFiles[0].text).toString("base64"))).default;

const files = [];
(function walk(d) {
  for (const n of readdirSync(d)) {
    const p = join(d, n);
    if (statSync(p).isDirectory()) { if (n !== "locales") walk(p); }
    else if (/\.tsx?$/.test(n) && n !== "i18n.ts") files.push(p);
  }
})(SRC);

const ph = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
let errors = 0, warnings = 0;
const err = (m) => { errors++; console.log("ERROR  " + m); };
const warn = (m) => { warnings++; console.log("warn   " + m); };

const keysUsed = new Set();
for (const f of files) {
  const src = readFileSync(f, "utf8");
  const rel = relative(SRC, f);
  const line = (i) => src.slice(0, i).split("\n").length;
  // t("…") / tData("…") with a literal argument
  for (const m of src.matchAll(/\b(?:t|tData)\(\s*("(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`)/g)) {
    let key;
    if (m[1][0] === "`") {
      if (m[1].includes("${")) { err(`${rel}:${line(m.index)} t(\`…\${…}\`) – use {placeholders} and a vars object`); continue; }
      key = m[1].slice(1, -1);
    } else key = JSON.parse(m[1]);
    keysUsed.add(key);
    if (!(key in dict)) { if (/[A-Za-zÄÖÜäöüß]{2}/.test(key)) err(`${rel}:${line(m.index)} missing English text for "${key}"`); }
    else if (ph(key) !== ph(dict[key])) err(`${rel}:${line(m.index)} placeholders differ for "${key}"`);
  }
  // German-looking text outside t()
  const stripped = src
    .replace(/\/\*[\s\S]*?\*\//g, (s) => s.replace(/[^\n]/g, " "))
    .replace(/(^|[^:"'`])\/\/[^\n]*/g, (s, a) => a)
    .replace(/\b(?:t|tData)\(\s*(?:"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`)/g, (s) => s.replace(/[^\n]/g, " "));
  const lines = stripped.split("\n");
  const GER = /[äöüßÄÖÜ]|\b(der|die|das|und|oder|nicht|kein|keine|für|mit|von|bei|wie|bis|pro|Monat|Monate|Jahr|Jahre|Wert|Menge|Kurs|Betrag|Notiz|Datum|Ausgaben|Einnahmen|Keine|Noch|Neue|Neu|Alle|Speichern|Abbrechen|Löschen|Bearbeiten)\b/;
  lines.forEach((l, i) => {
    if (/^\s*(import|export \{)/.test(l)) return;
    for (const m of l.matchAll(/"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|>([^<>{}]*)</g)) {
      const s = m[1] ?? m[2] ?? m[3] ?? "";
      if (s.length > 1 && GER.test(s) && !/^[a-z_]+$/.test(s)) warn(`${rel}:${i + 1} untranslated? ${JSON.stringify(s.slice(0, 70))}`);
    }
    // JSX text on its own line
    if (/^\s*[A-ZÄÖÜa-zäöü][^<>{}=;()]*[a-zäöü.:!?]\s*$/.test(l) && /[a-zäöüß]{3}/.test(l) && !/^\s*(return|const|let|if|else|case|import|export|type|interface|function)\b/.test(l) && GER.test(l)) warn(`${rel}:${i + 1} untranslated JSX text? ${JSON.stringify(l.trim().slice(0, 70))}`);
  });
}
for (const k of Object.keys(dict)) if (!(k in dict) || typeof dict[k] !== "string") err(`bad entry ${k}`);
console.log(`\n${files.length} files, ${keysUsed.size} keys used, ${Object.keys(dict).length} dictionary entries — ${errors} errors, ${warnings} warnings`);
process.exit(errors ? 1 : 0);
