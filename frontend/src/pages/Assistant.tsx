import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { get, send } from "../api";
import { t } from "../i18n";

type Msg = { role: "user" | "assistant"; content: string; tools?: { name: string; args: Record<string, unknown> }[]; error?: boolean };

const EXAMPLES = ["Wie hat sich mein Vermögen im letzten Jahr entwickelt?", "Wie viel kann ich mir sicher leihen?", "Reicht mein Geld, wenn ich mit 60 aufhöre?"];

/** Chat with the LLM configured under Settings. The model reads (never writes) your data through tools. */
export default function Assistant() {
  const cfg = useQuery({ queryKey: ["assistant-config"], queryFn: () => get("/assistant/config") });
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const chat = useMutation({
    mutationFn: (history: Msg[]) => send("POST", "/assistant/chat", { messages: history.filter((m) => !m.error).map(({ role, content }) => ({ role, content })) }),
    onSuccess: (r) => setMsgs((m) => [...m, { role: "assistant", content: r.reply, tools: r.tools }]),
    onError: (e: Error) => setMsgs((m) => [...m, { role: "assistant", content: e.message.replace(/^\d+ /, "").replace(/^\{"detail":"?|"?\}$/g, ""), error: true }]),
  });
  useEffect(() => { end.current?.scrollIntoView?.({ behavior: "smooth" }); }, [msgs, chat.isPending]);
  const ready = !!cfg.data?.model;
  const submit = (q: string) => {
    if (!q.trim() || chat.isPending) return;
    const next = [...msgs, { role: "user" as const, content: q.trim() }];
    setMsgs(next); setText(""); chat.mutate(next);
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t("Assistent")}</h1>
          <p>{t("Frag deine Finanzdaten. Das Modell liest sie über Werkzeuge (nur lesend) – eingestellt unter Einstellungen.")}</p>
        </div>
        {msgs.length > 0 && <button className="ghost" onClick={() => setMsgs([])}>{t("Neuer Chat")}</button>}
      </div>

      {cfg.data && !ready && (
        <div className="notice" style={{ marginBottom: 12 }}>
          {t("Noch kein Modell eingerichtet.")} <Link to="/einstellungen">{t("Zu den Einstellungen")}</Link>
        </div>
      )}

      <div className="card" style={{ display: "flex", flexDirection: "column", gap: 12, minHeight: 360 }}>
        {msgs.length === 0 && (
          <div className="empty">
            {t("Beispiele:")}
            <div className="row" style={{ justifyContent: "center", marginTop: 8, flexWrap: "wrap" }}>
              {EXAMPLES.map((q) => <button key={q} className="ghost small" disabled={!ready} onClick={() => submit(t(q))}>{t(q)}</button>)}
            </div>
          </div>
        )}
        {msgs.map((m, i) => (
          <div key={i} style={{ alignSelf: m.role === "user" ? "flex-end" : "flex-start", maxWidth: "85%" }}>
            <div className={m.error ? "notice" : ""} style={{
              whiteSpace: "pre-wrap", padding: "8px 12px", borderRadius: 12,
              background: m.error ? undefined : m.role === "user" ? "var(--accent-soft)" : "var(--surface-2)",
              color: m.error ? "var(--bad-text)" : undefined,
            }}>{m.content}</div>
            {m.tools && m.tools.length > 0 && (
              <div className="small muted" style={{ marginTop: 4 }}>
                {t("Genutzt:")} {m.tools.map((x, j) => <span key={j} className="pill" style={{ marginRight: 4 }} title={JSON.stringify(x.args)}>{x.name}</span>)}
              </div>
            )}
          </div>
        ))}
        {chat.isPending && <div className="muted small">{t("Denkt nach…")}</div>}
        <div ref={end} />
      </div>

      <form className="row" style={{ marginTop: 12, alignItems: "flex-end" }} onSubmit={(e) => { e.preventDefault(); submit(text); }}>
        <textarea style={{ flex: 1, minHeight: 44, resize: "vertical" }} rows={2} value={text} disabled={!ready}
          placeholder={t("Frage stellen…")} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(text); } }} />
        <button className="primary" disabled={!ready || chat.isPending || !text.trim()}>{t("Senden")}</button>
      </form>
      <p className="small muted" style={{ marginTop: 8 }}>{t("Hinweis: Deine Fragen und die abgerufenen Finanzdaten gehen an den eingestellten Modell-Anbieter. Keine Anlageberatung.")}</p>
    </>
  );
}
