import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { get, send } from "../api";
import { t } from "../i18n";

const PRESETS: [string, { provider: string; base_url: string; model: string }][] = [
  ["OpenAI", { provider: "openai", base_url: "https://api.openai.com/v1", model: "" }],
  ["Anthropic (Claude)", { provider: "anthropic", base_url: "https://api.anthropic.com", model: "" }],
  ["Ollama (lokal)", { provider: "openai", base_url: "http://host.docker.internal:11434/v1", model: "" }],
  ["LM Studio (lokal)", { provider: "openai", base_url: "http://host.docker.internal:1234/v1", model: "" }],
  ["OpenRouter", { provider: "openai", base_url: "https://openrouter.ai/api/v1", model: "" }],
];

/** Connect your own LLM (chat) and expose your data to external LLM clients (MCP). */
export default function AssistantSettings() {
  const qc = useQueryClient();
  const cfg = useQuery({ queryKey: ["assistant-config"], queryFn: () => get("/assistant/config") });
  const [f, setF] = useState({ provider: "openai", base_url: "", model: "", api_key: "", system_prompt: "", mcp_enabled: false, mcp_token: "" });
  const [newToken, setNewToken] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    if (cfg.data) setF((x) => ({ ...x, provider: cfg.data.provider, base_url: cfg.data.base_url, model: cfg.data.model, system_prompt: cfg.data.system_prompt, mcp_enabled: cfg.data.mcp_enabled }));
  }, [cfg.data]);

  const save = useMutation({
    mutationFn: () => send("PUT", "/assistant/config", {
      provider: f.provider, base_url: f.base_url, model: f.model, system_prompt: f.system_prompt, mcp_enabled: f.mcp_enabled,
      ...(f.api_key ? { api_key: f.api_key } : {}),
    }),
    onSuccess: () => { setF((x) => ({ ...x, api_key: "" })); qc.invalidateQueries({ queryKey: ["assistant-config"] }); setMsg({ ok: true, text: t("Gespeichert.") }); },
    onError: (e: Error) => setMsg({ ok: false, text: e.message }),
  });
  const test = useMutation({
    mutationFn: async () => { await save.mutateAsync(); return send("POST", "/assistant/test"); },
    onSuccess: (r) => setMsg({ ok: true, text: t("Verbindung ok – Antwort: {reply}", { reply: r.reply }) }),
    onError: (e: Error) => setMsg({ ok: false, text: e.message }),
  });
  const clearKey = useMutation({
    mutationFn: () => send("PUT", "/assistant/config", { api_key: "" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["assistant-config"] }),
  });
  const genToken = useMutation({
    mutationFn: () => send("POST", "/assistant/mcp-token"),
    onSuccess: (r) => { setNewToken(r.token); qc.invalidateQueries({ queryKey: ["assistant-config"] }); },
  });
  const clearToken = useMutation({
    mutationFn: () => send("PUT", "/assistant/config", { mcp_token: "" }),
    onSuccess: () => { setNewToken(""); qc.invalidateQueries({ queryKey: ["assistant-config"] }); },
  });

  const mcpUrl = `${location.origin}/mcp`;
  const auth = newToken ? ` --header "Authorization: Bearer ${newToken}"` : cfg.data?.mcp_token_set ? ` --header "Authorization: Bearer <${t("dein Token")}>"` : "";
  const field = (label: string, el: React.ReactNode) => <label className="field" style={{ flex: 1, minWidth: 220 }}>{label}{el}</label>;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t("Einstellungen")}</h1>
          <p>{t("Assistent: eigenes Sprachmodell anbinden (Chat) und die eigenen Daten für externe KI-Clients freigeben (MCP).")}</p>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <h2>{t("1. Sprachmodell für den Chat")}</h2>
        <p className="small muted">{t("Jeder OpenAI-kompatible Dienst funktioniert (OpenAI, Ollama, LM Studio, OpenRouter, vLLM …) sowie Anthropic. Der API-Schlüssel wird nur in deiner Datenbank gespeichert und nie wieder angezeigt.")}</p>
        <div className="row" style={{ marginBottom: 10, flexWrap: "wrap" }}>
          <span className="small">{t("Vorlage:")}</span>
          {PRESETS.map(([n, p]) => <button key={n} type="button" className="ghost small" onClick={() => setF({ ...f, ...p })}>{t(n)}</button>)}
        </div>
        <div className="row" style={{ rowGap: 10, flexWrap: "wrap" }}>
          {field(t("Schnittstelle"), <select value={f.provider} onChange={(e) => setF({ ...f, provider: e.target.value })}>
            <option value="openai">{t("OpenAI-kompatibel")}</option><option value="anthropic">Anthropic</option></select>)}
          {field(t("Basis-URL"), <input value={f.base_url} onChange={(e) => setF({ ...f, base_url: e.target.value })} />)}
          {field(t("Modell"), <input value={f.model} placeholder="gpt-4o, claude-sonnet-4-5, llama3.1 …" onChange={(e) => setF({ ...f, model: e.target.value })} />)}
          {field(t("API-Schlüssel"), <input type="password" autoComplete="off" value={f.api_key}
            placeholder={cfg.data?.api_key_set ? t("gespeichert – leer lassen zum Behalten") : t("optional bei lokalen Modellen")} onChange={(e) => setF({ ...f, api_key: e.target.value })} />)}
        </div>
        <label className="field" style={{ marginTop: 10 }}>{t("Zusätzlicher System-Prompt (optional)")}
          <textarea rows={3} value={f.system_prompt} onChange={(e) => setF({ ...f, system_prompt: e.target.value })} /></label>
        <div className="row" style={{ marginTop: 12 }}>
          <button className="primary" disabled={save.isPending} onClick={() => save.mutate()}>{t("Speichern")}</button>
          <button className="ghost" disabled={test.isPending || !f.model} onClick={() => test.mutate()}>{test.isPending ? t("Teste…") : t("Verbindung testen")}</button>
          {cfg.data?.api_key_set && <button className="ghost danger" onClick={() => clearKey.mutate()}>{t("Schlüssel löschen")}</button>}
        </div>
        {msg && <p className="small" style={{ marginTop: 8, color: msg.ok ? "var(--good-text)" : "var(--bad-text)", whiteSpace: "pre-wrap" }}>{msg.text}</p>}
        <p className="small muted" style={{ marginTop: 8 }}>{t("Läuft die App in Docker und das Modell auf deinem Rechner, nimm host.docker.internal statt localhost.")}</p>
      </div>

      <div className="card">
        <h2>{t("2. MCP-Server für externe KI-Clients")}</h2>
        <p className="small muted">{t("Claude Desktop, Claude Code, Cursor u. a. können mit denselben lesenden Werkzeugen auf deine Finanzdaten zugreifen. Standardmäßig aus.")}</p>
        <label className="check"><input type="checkbox" checked={f.mcp_enabled}
          onChange={(e) => { setF({ ...f, mcp_enabled: e.target.checked }); send("PUT", "/assistant/config", { mcp_enabled: e.target.checked }).then(() => qc.invalidateQueries({ queryKey: ["assistant-config"] })); }} /> {t("MCP-Server aktivieren")}</label>
        <div className="row" style={{ marginTop: 10, flexWrap: "wrap" }}>
          <span className="small">{t("Zugriffstoken:")} {cfg.data?.mcp_token_set ? t("gesetzt") : t("keiner")}</span>
          <button className="ghost small" onClick={() => genToken.mutate()}>{cfg.data?.mcp_token_set ? t("Neu erzeugen") : t("Token erzeugen")}</button>
          {cfg.data?.mcp_token_set && <button className="ghost small danger" onClick={() => clearToken.mutate()}>{t("Entfernen")}</button>}
        </div>
        {newToken && <p className="notice" style={{ marginTop: 8, wordBreak: "break-all" }}>{t("Neuer Token (wird nur jetzt angezeigt):")} <code>{newToken}</code></p>}
        {f.mcp_enabled && (
          <div style={{ marginTop: 12 }}>
            <p className="small">{t("Adresse:")} <code>{mcpUrl}</code></p>
            <p className="small">{t("Claude Code:")}</p>
            <pre className="notice" style={{ overflowX: "auto" }}>{`claude mcp add --transport http personal-finance-manager ${mcpUrl}${auth}`}</pre>
            <p className="small">{t("Andere Clients (JSON):")}</p>
            <pre className="notice" style={{ overflowX: "auto" }}>{JSON.stringify({ mcpServers: { "personal-finance-manager": { type: "http", url: mcpUrl, ...(auth ? { headers: { Authorization: "Bearer <token>" } } : {}) } } }, null, 2)}</pre>
            {!cfg.data?.mcp_token_set && <p className="small" style={{ color: "var(--bad-text)" }}>{t("Ohne Token kann jeder, der den Port erreicht, deine Daten lesen. Der Port ist standardmäßig nur lokal erreichbar – setze trotzdem einen Token.")}</p>}
          </div>
        )}
      </div>
    </>
  );
}
