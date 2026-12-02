"""Assistant: (1) chat with a user-configured LLM that can call read-only finance tools,
(2) the same tools exposed as an MCP server (/mcp) for external clients.

The app only ever *reads* through these tools; nothing here can change your books.
"""
from __future__ import annotations

import json
import secrets
from typing import Any, Callable

import httpx
from fastapi import APIRouter, HTTPException, Request
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel

from .db import conn

router = APIRouter()

DEFAULTS: dict[str, Any] = {
    "provider": "openai",          # openai = any OpenAI-compatible /chat/completions API (OpenAI, Ollama, LM Studio, vLLM, OpenRouter…)
    "base_url": "https://api.openai.com/v1",
    "model": "",
    "api_key": "",
    "system_prompt": "",
    "max_tool_rounds": 6,
    "mcp_enabled": False,
    "mcp_token": "",
}
SECRET_KEYS = ("api_key", "mcp_token")
MAX_TOOL_CHARS = 14000

SYSTEM_PROMPT = (
    "You are the assistant inside a self-hosted personal finance app. Use the tools to read the user's real data "
    "before answering questions about their finances; never invent numbers. Amounts are in EUR unless stated. "
    "You can only read data, not change it. Projections and loan limits are simplified models, not financial advice. "
    "Answer in the user's language, concisely."
)


# ------------------------------------------------------------------ config

def load_config() -> dict[str, Any]:
    with conn() as c:
        rows = c.execute("SELECT key, value FROM assistant_config").fetchall()
    cfg = dict(DEFAULTS)
    cfg.update({r["key"]: r["value"] for r in rows if r["key"] in DEFAULTS})
    return cfg


def public_config(cfg: dict[str, Any]) -> dict[str, Any]:
    out = {k: v for k, v in cfg.items() if k not in SECRET_KEYS}
    for k in SECRET_KEYS:
        out[k + "_set"] = bool(cfg.get(k))
    return out


class ConfigIn(BaseModel):
    provider: str | None = None
    base_url: str | None = None
    model: str | None = None
    api_key: str | None = None        # None = keep, "" = clear
    system_prompt: str | None = None
    max_tool_rounds: int | None = None
    mcp_enabled: bool | None = None
    mcp_token: str | None = None      # None = keep, "" = clear


@router.get("/api/assistant/config")
def get_config():
    return public_config(load_config())


@router.put("/api/assistant/config")
def put_config(body: ConfigIn):
    data = body.model_dump(exclude_none=True)
    if "provider" in data and data["provider"] not in ("openai", "anthropic"):
        raise HTTPException(400, "provider: openai | anthropic")
    if "max_tool_rounds" in data:
        data["max_tool_rounds"] = min(max(data["max_tool_rounds"], 1), 12)
    if "base_url" in data:
        data["base_url"] = data["base_url"].strip().rstrip("/")
    with conn() as c:
        for k, v in data.items():
            c.execute("INSERT INTO assistant_config (key, value) VALUES (%s, %s::jsonb) "
                      "ON CONFLICT (key) DO UPDATE SET value = excluded.value", (k, json.dumps(v)))
        c.commit()
    return public_config(load_config())


@router.post("/api/assistant/mcp-token")
def new_mcp_token():
    """Generates a random token. It is returned once; afterwards only 'set' is visible."""
    tok = secrets.token_urlsafe(32)
    with conn() as c:
        c.execute("INSERT INTO assistant_config (key, value) VALUES ('mcp_token', %s::jsonb) "
                  "ON CONFLICT (key) DO UPDATE SET value = excluded.value", (json.dumps(tok),))
        c.commit()
    return {"token": tok}


# ------------------------------------------------------------------ tools (read-only)

def _main():
    from . import main   # late import: main includes this router
    return main


def _obj(props: dict[str, Any] | None = None, required: list[str] | None = None) -> dict[str, Any]:
    return {"type": "object", "properties": props or {}, "required": required or []}


_DATE = {"type": "string", "description": "ISO date YYYY-MM-DD, default today"}


def t_summary(on: str | None = None, known_at: str | None = None):
    return _main().summary(on, known_at)


def t_holdings(on: str | None = None, include_closed: bool = False):
    return _main().holdings(on, None, include_closed)


def t_history(start: str | None = None, end: str | None = None, step: int = 30):
    return _main().series(start, end, None, step)


def t_changes(limit: int = 20):
    return _main().changes(min(max(limit, 1), 100))


def t_plan(scenario: int | None = None, on: str | None = None):
    return _main().plan(scenario, on, None)


def t_compare(on: str | None = None):
    return _main().plan_compare(on)


def t_projection(scenario: int | None = None, extra_monthly: float = 0, expected_return: float | None = None):
    return _main().projection(scenario, True, extra_monthly, expected_return)


def t_withdrawal(start_age: float | None = None, consumption: float | None = None, strategy: str = "fixed"):
    return _main().withdrawal_calc(start_age=start_age, consumption=consumption, strategy=strategy)


def t_credit(on: str | None = None, loan: float | None = None):
    return _main().credit_calc(on, None, loan, False)


TOOLS: list[dict[str, Any]] = [
    {"name": "net_worth_summary", "fn": t_summary,
     "description": "Net worth, assets, debts, savings rate and comparisons (30 days, YTD, 1 year) on a day.",
     "schema": _obj({"on": _DATE, "known_at": {"type": "string", "description": "optional: what the books said at this timestamp"}})},
    {"name": "holdings", "fn": t_holdings,
     "description": "All positions (accounts, funds/ETFs, debts) with value, quantity and category on a day.",
     "schema": _obj({"on": _DATE, "include_closed": {"type": "boolean"}})},
    {"name": "net_worth_history", "fn": t_history,
     "description": "Net worth time series. step = days between points (default 30).",
     "schema": _obj({"start": _DATE, "end": _DATE, "step": {"type": "integer"}})},
    {"name": "recent_changes", "fn": t_changes,
     "description": "Audit trail: latest batches (check-ins, corrections, trades, plan changes).",
     "schema": _obj({"limit": {"type": "integer"}})},
    {"name": "budget_plan", "fn": t_plan,
     "description": "Monthly budget plan (income, consumption, saving, lines) for a scenario.",
     "schema": _obj({"scenario": {"type": "integer", "description": "scenario id, default base"}, "on": _DATE})},
    {"name": "budget_scenarios", "fn": t_compare,
     "description": "Compare all budget scenarios (income, consumption, saving).",
     "schema": _obj({"on": _DATE})},
    {"name": "retirement_projection", "fn": t_projection,
     "description": "Monte Carlo projection of the portfolio incl. savings rate, pensions and life events.",
     "schema": _obj({"scenario": {"type": "integer"}, "extra_monthly": {"type": "number"},
                     "expected_return": {"type": "number", "description": "override, e.g. 0.05"}})},
    {"name": "withdrawal_check", "fn": t_withdrawal,
     "description": "Retirement withdrawal simulation: success rate and safe spending. strategy: fixed | percent | guardrails.",
     "schema": _obj({"start_age": {"type": "number"}, "consumption": {"type": "number", "description": "net spending per month"},
                     "strategy": {"type": "string", "enum": ["fixed", "percent", "guardrails"]}})},
    {"name": "safe_loan", "fn": t_credit,
     "description": "Maximum safe securities-backed loan (margin-call risk) and crash tests; optionally for a planned loan amount.",
     "schema": _obj({"on": _DATE, "loan": {"type": "number", "description": "planned loan in EUR"}})},
]
TOOL_MAP: dict[str, Callable[..., Any]] = {t["name"]: t["fn"] for t in TOOLS}


def run_tool(name: str, args: dict[str, Any] | None) -> str:
    fn = TOOL_MAP.get(name)
    if fn is None:
        return json.dumps({"error": f"unknown tool {name}"})
    try:
        data = jsonable_encoder(fn(**(args or {})))
        text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    except HTTPException as e:
        return json.dumps({"error": e.detail})
    except TypeError as e:
        return json.dumps({"error": f"bad arguments: {e}"})
    except Exception as e:  # noqa: BLE001 - tool errors go back to the model, not the user's server log only
        return json.dumps({"error": f"{type(e).__name__}: {e}"})
    if len(text) > MAX_TOOL_CHARS:
        text = text[:MAX_TOOL_CHARS] + f'… [truncated, {len(text)} chars total – ask with narrower arguments]'
    return text


# ------------------------------------------------------------------ chat (LLM providers)

class ChatIn(BaseModel):
    messages: list[dict[str, Any]]     # [{role: user|assistant, content: str}]


def _post(url: str, headers: dict[str, str], body: dict[str, Any]) -> dict[str, Any]:
    try:
        r = httpx.post(url, headers=headers, json=body, timeout=120)
    except httpx.HTTPError as e:
        raise HTTPException(502, f"LLM not reachable: {type(e).__name__}: {e}") from e
    if r.status_code >= 400:
        raise HTTPException(502, f"LLM error {r.status_code}: {r.text[:400]}")
    return r.json()


def _openai_round(cfg, msgs):
    headers = {"Content-Type": "application/json"}
    if cfg["api_key"]:
        headers["Authorization"] = f"Bearer {cfg['api_key']}"
    tools = [{"type": "function", "function": {"name": t["name"], "description": t["description"], "parameters": t["schema"]}} for t in TOOLS]
    d = _post(cfg["base_url"] + "/chat/completions", headers, {"model": cfg["model"], "messages": msgs, "tools": tools})
    m = d["choices"][0]["message"]
    calls = [{"id": c["id"], "name": c["function"]["name"], "args": _loads(c["function"].get("arguments"))} for c in m.get("tool_calls") or []]
    return m, m.get("content") or "", calls


def _anthropic_round(cfg, msgs, system):
    headers = {"x-api-key": cfg["api_key"], "anthropic-version": "2023-06-01", "Content-Type": "application/json"}
    tools = [{"name": t["name"], "description": t["description"], "input_schema": t["schema"]} for t in TOOLS]
    d = _post(cfg["base_url"] + "/v1/messages", headers,
              {"model": cfg["model"], "max_tokens": 4096, "system": system, "messages": msgs, "tools": tools})
    blocks = d.get("content") or []
    text = "".join(b.get("text", "") for b in blocks if b.get("type") == "text")
    calls = [{"id": b["id"], "name": b["name"], "args": b.get("input") or {}} for b in blocks if b.get("type") == "tool_use"]
    return blocks, text, calls


def _loads(s: Any) -> dict[str, Any]:
    if isinstance(s, dict):
        return s
    try:
        v = json.loads(s or "{}")
        return v if isinstance(v, dict) else {}
    except ValueError:
        return {}


def chat_once(history: list[dict[str, Any]]) -> dict[str, Any]:
    cfg = load_config()
    if not cfg["model"]:
        raise HTTPException(400, "No model configured – open Settings → Assistant.")
    if cfg["provider"] == "anthropic" and not cfg["api_key"]:
        raise HTTPException(400, "Anthropic needs an API key.")
    if cfg["provider"] == "anthropic" and "anthropic" not in cfg["base_url"] and cfg["base_url"].endswith("/v1"):
        cfg["base_url"] = cfg["base_url"][:-3]
    system = SYSTEM_PROMPT + ("\n\n" + cfg["system_prompt"] if cfg["system_prompt"].strip() else "")
    base = [{"role": m["role"], "content": str(m.get("content", ""))} for m in history if m.get("role") in ("user", "assistant")]
    used: list[dict[str, Any]] = []
    msgs = ([{"role": "system", "content": system}] if cfg["provider"] == "openai" else []) + base
    for _ in range(int(cfg["max_tool_rounds"]) + 1):
        if cfg["provider"] == "openai":
            raw, text, calls = _openai_round(cfg, msgs)
            msgs.append(raw)
        else:
            raw, text, calls = _anthropic_round(cfg, msgs, system)
            msgs.append({"role": "assistant", "content": raw})
        if not calls:
            return {"reply": text, "tools": used}
        results = []
        for c in calls:
            out = run_tool(c["name"], c["args"])
            used.append({"name": c["name"], "args": c["args"]})
            results.append((c, out))
        if cfg["provider"] == "openai":
            msgs += [{"role": "tool", "tool_call_id": c["id"], "content": out} for c, out in results]
        else:
            msgs.append({"role": "user", "content": [{"type": "tool_result", "tool_use_id": c["id"], "content": out} for c, out in results]})
    return {"reply": "(Stopped: too many tool calls. Ask a narrower question.)", "tools": used}


@router.post("/api/assistant/chat")
def chat(body: ChatIn):
    if not body.messages:
        raise HTTPException(400, "messages required")
    return chat_once(body.messages[-40:])


@router.post("/api/assistant/test")
def test_connection():
    r = chat_once([{"role": "user", "content": "Reply with the single word: ok"}])
    return {"ok": True, "reply": r["reply"][:200]}


# ------------------------------------------------------------------ MCP server (streamable HTTP, stateless JSON)

PROTOCOL = "2025-03-26"


def _rpc_ok(i, result):
    return {"jsonrpc": "2.0", "id": i, "result": result}


def _rpc_err(i, code, msg):
    return {"jsonrpc": "2.0", "id": i, "error": {"code": code, "message": msg}}


def _handle(msg: dict[str, Any]):
    i, method, params = msg.get("id"), msg.get("method"), msg.get("params") or {}
    if i is None:                       # notification (e.g. notifications/initialized)
        return None
    if method == "initialize":
        return _rpc_ok(i, {"protocolVersion": params.get("protocolVersion") or PROTOCOL,
                           "capabilities": {"tools": {"listChanged": False}},
                           "serverInfo": {"name": "personal-finance-manager", "version": "1.0"},
                           "instructions": "Read-only access to a personal finance ledger. Amounts are EUR."})
    if method == "ping":
        return _rpc_ok(i, {})
    if method == "tools/list":
        return _rpc_ok(i, {"tools": [{"name": t["name"], "description": t["description"], "inputSchema": t["schema"],
                                      "annotations": {"readOnlyHint": True}} for t in TOOLS]})
    if method == "tools/call":
        name = params.get("name")
        if name not in TOOL_MAP:
            return _rpc_err(i, -32602, f"unknown tool {name}")
        out = run_tool(name, params.get("arguments"))
        return _rpc_ok(i, {"content": [{"type": "text", "text": out}], "isError": out.startswith('{"error"')})
    return _rpc_err(i, -32601, f"method not found: {method}")


@router.post("/mcp")
async def mcp(request: Request):
    cfg = load_config()
    if not cfg["mcp_enabled"]:
        return JSONResponse(_rpc_err(None, -32000, "MCP server is disabled (Settings → Assistant)"), status_code=403)
    if cfg["mcp_token"]:
        got = request.headers.get("authorization", "")
        if not secrets.compare_digest(got, "Bearer " + cfg["mcp_token"]):
            return JSONResponse(_rpc_err(None, -32001, "unauthorized"), status_code=401)
    try:
        payload = await request.json()
    except ValueError:
        return JSONResponse(_rpc_err(None, -32700, "parse error"), status_code=400)
    if isinstance(payload, list):
        res = [r for r in (_handle(m) for m in payload) if r is not None]
        return JSONResponse(res) if res else Response(status_code=202)
    res = _handle(payload)
    return JSONResponse(res) if res is not None else Response(status_code=202)


@router.get("/mcp")
def mcp_get():
    return Response(status_code=405, headers={"Allow": "POST"})
