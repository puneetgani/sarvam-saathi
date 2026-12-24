"""Saathi backend: serves the app, keeps its data, proxies Sarvam with your key
and answers the Voice Agents hooks. Run: uvicorn app.main:app --port 8787"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import secrets
import time
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

import httpx
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from .agent import (SAMPLE_RED_FLAG_PAYLOAD, apply_call_end, build_agent_config, call_language, flatten_payload,
                    keep_safety, now_iso, on_start_variables, process_call_end)
from .samvaad import Samvaad, call_from_attempt, is_final, parse_time, slot_at, to_e164, to_iso, will_retry
from .sarvam import EXTRACT, SUMMARISE, ApiError, Sarvam
from .store import Store, merge_state

ROOT = Path(__file__).resolve().parents[2]
load_dotenv(ROOT / ".env")  # real environment variables win

log = logging.getLogger("uvicorn.error")
MAX_BODY = 25_000_000
LOCAL_HOSTS = {"localhost", "127.0.0.1", "[::1]"}
LOCAL_ORIGINS = {"localhost", "127.0.0.1", "::1"}
PROXY_HEADERS = ("x-forwarded-for", "x-forwarded-host", "forwarded", "cf-connecting-ip")
# What placing a real call needs, all from .env. Samvaad has its own API key and
# refuses the one for the model APIs.
CALL_SETTINGS = ("SARVAM_AGENTS_KEY", "SARVAM_ORG_ID", "SARVAM_WORKSPACE_ID", "SARVAM_AGENT_ID",
                 "SARVAM_AGENT_VERSION", "SARVAM_CONNECTION_ID", "SARVAM_AGENT_PHONE")
SYNC_SECONDS = 60  # Sarvam caches call results for this long
CALL_GAP_SECONDS = 60

store = Store(Path(os.environ.get("STORE_PATH") or ROOT / "data" / "store.json"))


def env(name: str) -> str:
    return (os.environ.get(name) or "").strip()


def public_url() -> str:
    return env("PUBLIC_URL").rstrip("/") or f"http://localhost:{env('PORT') or 8787}"


@asynccontextmanager
async def lifespan(app: FastAPI):
    if env("PUBLIC_URL") and not env("HOOK_SECRET"):
        log.warning("PUBLIC_URL is set without HOOK_SECRET: anyone who finds the address can call your hooks.")
    async with httpx.AsyncClient(timeout=60) as http:
        app.state.http = http
        app.state.sync_error = ""
        app.state.last_call = None
        watcher = asyncio.create_task(watch_calls())
        yield
        watcher.cancel()


app = FastAPI(title="Saathi", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


@app.exception_handler(ApiError)
async def api_error(_: Request, e: ApiError) -> JSONResponse:
    return JSONResponse({"error": e.message, "detail": e.detail}, status_code=e.status)


@app.exception_handler(Exception)
async def unexpected(_: Request, e: Exception) -> JSONResponse:
    return JSONResponse({"error": "Something went wrong on the server. Check its log."}, status_code=500)


@app.middleware("http")
async def guard(request: Request, call_next):
    """/api holds health details and can place calls and spend Sarvam credits, so
    neither a public tunnel set up for the hooks nor another website open in the
    browser may reach it. Hooks have their own secret."""
    path = request.url.path
    if path.startswith("/api/") and env("ALLOW_REMOTE_API") != "1":
        host = re.sub(r":\d+$", "", request.headers.get("host", ""))
        origin = request.headers.get("origin")
        if (host not in LOCAL_HOSTS or any(h in request.headers for h in PROXY_HEADERS)
                or (origin and urlsplit(origin).hostname not in LOCAL_ORIGINS)):
            return JSONResponse({"error": "The app only answers on this computer."}, status_code=403)
    if path.startswith("/hooks/") and env("HOOK_SECRET"):
        given = request.headers.get("x-hook-secret", "")
        if not secrets.compare_digest(given.encode(), env("HOOK_SECRET").encode()):
            return JSONResponse({"error": "bad hook secret"}, status_code=401)
    return await call_next(request)


async def json_body(request: Request) -> dict:
    data = bytearray()
    async for chunk in request.stream():
        data += chunk
        if len(data) > MAX_BODY:
            raise ApiError(413, "That is too large to send.")
    if not data:
        return {}
    try:
        out = json.loads(data)
    except ValueError:
        raise ApiError(400, "The request was not valid JSON.")
    if not isinstance(out, dict):
        raise ApiError(400, "The request must be a JSON object.")
    return out


def sarvam(request: Request) -> Sarvam:
    """The key from this browser's settings, or the server's own."""
    key = request.headers.get("x-sarvam-key", "").strip() or env("SARVAM_API_KEY")
    return Sarvam(request.app.state.http, key)


def samvaad() -> Samvaad:
    return Samvaad(app.state.http, {name: env(name) for name in CALL_SETTINGS})


def text_of(body: dict, key: str = "text") -> str:
    text = str(body.get(key) or "").strip()
    if not text:
        raise ApiError(400, f"Missing {key}.")
    return text


Body = Depends(json_body)
Api = Depends(sarvam)


# ---------- app state ----------

@app.get("/api/status")
async def status(request: Request, api: Sarvam = Api) -> dict:
    source = "browser" if request.headers.get("x-sarvam-key", "").strip() else "env" if api.key else "none"
    return {"backend": True, "sarvamKey": bool(api.key), "keySource": source, "publicUrl": public_url(),
            "calling": {"missing": samvaad().missing, "error": app.state.sync_error}}


@app.get("/api/state")
async def get_state() -> dict:
    return store.load()


@app.put("/api/state")
async def put_state(replace: bool = False, body: dict = Body) -> dict:
    async with store.lock:
        # After "Start fresh", older calls must not come back from Sarvam.
        store.save({**body, "callsSince": now_iso()} if replace else merge_state(store.load(), body))
    return {"ok": True}


@app.get("/api/updates")
async def updates() -> dict:
    """What hooks may have changed since the browser loaded, without the audio."""
    s = store.load()
    messages = [{k: m.get(k) for k in ("id", "status", "playedAt")} for m in s.get("messages") or []]
    return {**{k: s.get(k) or [] for k in ("calls", "alerts", "requests")}, "messages": messages}


@app.get("/api/agent-config")
async def agent_config() -> dict:
    return build_agent_config(store.load(), public_url())


# ---------- Sarvam ----------

@app.post("/api/check-key")
async def check_key(api: Sarvam = Api) -> dict:
    await api.check_key()
    return {"ok": True}


@app.post("/api/documents/parse")
async def parse_document(body: dict = Body, api: Sarvam = Api) -> dict:
    text = body.get("text") or await api.parse_document(
        body.get("fileBase64"), body.get("filename") or "document.pdf",
        body.get("mime") or "application/pdf", body.get("language") or "en-IN")
    return {**await api.chat_json(EXTRACT, str(text)[:20000]), "text": text}


@app.post("/api/tts")
async def tts(body: dict = Body, api: Sarvam = Api) -> dict:
    try:
        pace = float(body.get("pace") or 1)
    except (TypeError, ValueError):
        raise ApiError(400, "Speech speed must be a number.")
    audio = await api.tts(text_of(body), body.get("language") or "hi-IN", pace,
                          body.get("speaker") or "ritu", body.get("voiceId"))
    return {"audio": audio, "mime": "audio/wav"}


@app.post("/api/voice/create")
async def create_voice(body: dict = Body, api: Sarvam = Api) -> dict:
    if body.get("consent") is not True:
        raise ApiError(400, "Consent is required: only clone your own voice.")
    return await api.create_voice(body.get("audioBase64"), str(body.get("name") or "Family voice"),
                                  body.get("language") or "hi-IN")


@app.post("/api/stt")
async def stt(body: dict = Body, api: Sarvam = Api) -> dict:
    return await api.stt(body.get("audioBase64"), body.get("mime") or "audio/wav",
                         body.get("mode") or "codemix", body.get("language") or "unknown")


@app.post("/api/translate")
async def translate(body: dict = Body, api: Sarvam = Api) -> dict:
    return {"text": await api.translate(text_of(body), body.get("source") or "auto", body.get("target") or "en-IN",
                                        body.get("mode") or "modern-colloquial")}


@app.post("/api/transliterate")
async def transliterate(body: dict = Body, api: Sarvam = Api) -> dict:
    return {"text": await api.transliterate(text_of(body), body.get("source") or "en-IN",
                                            body.get("target") or "hi-IN")}


@app.post("/api/lid")
async def identify_language(body: dict = Body, api: Sarvam = Api) -> dict:
    return await api.identify_language(text_of(body))


@app.post("/api/decide")
async def decide(body: dict = Body, api: Sarvam = Api) -> dict:
    return await api.decide(body.get("state") or body)


@app.post("/api/agent/polish")
async def polish(body: dict = Body, api: Sarvam = Api) -> dict:
    instruction, greeting = text_of(body, "instruction"), text_of(body, "greeting")
    out = await api.chat_json(
        "You improve voice-agent instructions for an AI that phones an elderly Indian parent for a family member. "
        "Keep every safety rule word for word, and keep every {{variable}}. Keep it short, warm and clear. Return only JSON "
        '{"instruction":"...","greeting":"...","greeting_variants":["...","...","..."]}. The greeting must keep the '
        f"AI disclosure. Write greeting_variants in {body.get('languageName') or 'Hindi'}, in the family member's own "
        "style: only the opening hello, one short sentence each. The app adds the AI disclosure after it.",
        json.dumps({"instruction": instruction, "greeting": greeting, "style": body.get("style")}, ensure_ascii=False))
    return keep_safety(out, instruction, greeting)


@app.post("/api/summarize")
async def summarize(body: dict = Body, api: Sarvam = Api) -> dict:
    return await api.chat_json(SUMMARISE, _dump(body.get("transcript") or text_of(body)))


# ---------- calls ----------

def _dump(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False)


def current_slot() -> str:
    return slot_at(datetime.now(timezone.utc))


async def enrich(payload: dict, state: dict, api: Sarvam) -> dict:
    """Score, summarise and translate a real call. Any step may fail; the call
    itself must still be recorded."""
    out = dict(payload)
    v = flatten_payload(payload)

    async def attempt(label: str, work) -> Any:
        try:
            return await work
        except Exception as e:  # noqa: BLE001 - losing the call would be worse
            log.error("on-end hook: %s failed: %s", label, e)
            return None

    transcript = payload.get("transcript") or ""
    known = {k: x for k, x in v.items() if k not in
             ("transcript", "output_variables", "variables", "collected_fields", "extracted_variables")}
    scores = await attempt("Decisions", api.decide({"variables": known, "transcript": transcript}))
    if scores:
        out["decisions"] = scores
    summary = v.get("summary")
    if not summary and transcript:
        made = await attempt("summary", api.chat_json(SUMMARISE, _dump(transcript)))
        summary = (made or {}).get("summary")
        if summary:
            out["summary"] = summary
    language = (state.get("me") or {}).get("summaryLanguage") or "en-IN"
    if summary and language != "en-IN":
        out["summary_translated"] = await attempt("translation", api.translate(str(summary), "auto", language)) or ""
    return out


async def record_call(payload: dict) -> dict:
    payload = {**payload, "ended_at": to_iso(payload.get("ended_at"))}
    async with store.lock:
        state = store.load()
        # Webhooks get retried. Do not raise the same alerts twice.
        if any(c.get("id") == payload.get("call_id") for c in state.get("calls") or []):
            return {"ok": True, "duplicate": True}
        out = process_call_end(payload, state)
        store.save(apply_call_end(state, out))
    return {"ok": True, **out}


async def opening_line(state: dict, code: str, api: Sarvam) -> str:
    """The family's hello and the AI disclosure, in the language of the call.
    Empty if it can't be translated: the call then opens with Samvaad's greeting."""
    hello = str((state.get("style") or {}).get("greeting") or "").strip()
    bot = (state.get("purpose") or {}).get("botName") or "Saathi"
    owner = (state.get("me") or {}).get("name") or "your family"
    disclosure = f"I am {bot}, an AI assistant that {owner} set up to check on you."

    async def translate(text: str, source: str) -> str:
        try:
            return await api.translate(text, source, code, "formal")  # respectful: a parent is listening
        except Exception as e:  # noqa: BLE001 - the call matters more than its first line
            log.error("Could not translate the opening line: %s", e)
            return ""

    if code != "en-IN":
        disclosure = await translate(disclosure, "en-IN")
    if not disclosure:
        return ""
    if hello:
        hello = await translate(hello, "auto") or hello  # refused when it is already in that language
    return f"{hello} {disclosure}".strip()


@app.post("/api/call")
async def call_parent() -> dict:
    """Asks Sarvam to phone the parent now. The result arrives through sync_calls."""
    line = samvaad()
    if line.missing:
        raise ApiError(409, f"Real calls need these in .env first: {', '.join(line.missing)}.")
    state = store.load()
    phone = to_e164((state.get("parent") or {}).get("phone"))
    last = app.state.last_call
    if last is not None and time.monotonic() - last < CALL_GAP_SECONDS:
        raise ApiError(409, "A call was placed less than a minute ago. Wait a little before calling again.")
    app.state.last_call = time.monotonic()
    try:
        code, language = call_language(state)
        opening = await opening_line(state, code, Sarvam(app.state.http, env("SARVAM_API_KEY")))
        attempt = await line.place_call(phone, on_start_variables(state, current_slot()), language, opening)
    except ApiError as e:
        if e.status != 504:  # after a timeout, the phone may still be ringing
            app.state.last_call = None
        raise
    return {"ok": True, "attemptId": attempt}


async def sync_calls() -> None:
    """Records finished calls from Sarvam: ones placed here, and ones started
    from the Samvaad dashboard or a campaign."""
    line = samvaad()
    if not line.can_read:
        return
    state = store.load()
    since = datetime.now(timezone.utc) - timedelta(days=3)
    since = max(since, parse_time(state.get("callsSince")) or since)
    known = {c.get("id") for c in state.get("calls") or []}
    for a in await line.attempts(since):
        if a["attempt_id"] in known or not is_final(a, datetime.now(timezone.utc)):
            continue
        transcript = []
        if a.get("interaction_id"):
            try:
                transcript = await line.transcript(a["interaction_id"])
            except ApiError as e:
                log.error("No transcript for call %s: %s", a["attempt_id"], e)
        await finish_call(call_from_attempt(a, transcript), Sarvam(app.state.http, env("SARVAM_API_KEY")))


async def finish_call(payload: dict, api: Sarvam) -> dict:
    answered = (payload.get("status") or "completed") == "completed"
    if api.key and answered and not payload.get("simulated"):
        payload = await enrich(payload, store.load(), api)
    return await record_call(payload)


async def watch_calls() -> None:
    while True:
        try:
            await sync_calls()
            error = ""
        except Exception as e:  # noqa: BLE001 - keep watching whatever happens
            error = str(e) or type(e).__name__
        if error and error != app.state.sync_error:
            log.error("Could not read calls from Sarvam: %s", error)
        app.state.sync_error = error
        await asyncio.sleep(SYNC_SECONDS)


@app.post("/api/simulate-call")
async def simulate_call() -> dict:
    return await record_call({**SAMPLE_RED_FLAG_PAYLOAD, "call_id": f"sim_{time.time_ns()}", "ended_at": now_iso()})


@app.post("/hooks/on-start")
async def on_start(body: dict = Body) -> dict:
    variables = on_start_variables(store.load(), body.get("call_slot") or current_slot())
    return {"variables": variables, **variables}


@app.post("/hooks/on-end")
async def on_end(body: dict = Body, api: Sarvam = Api) -> dict:
    if body.get("attempt_id"):  # Sarvam's own webhook format
        if will_retry(body):
            return {"ok": True, "pending": True}
        body = call_from_attempt(body)
    return await finish_call(body, api)


@app.api_route("/api/{path:path}", methods=["GET", "POST", "PUT", "DELETE"], include_in_schema=False)
@app.api_route("/hooks/{path:path}", methods=["GET", "POST", "PUT", "DELETE"], include_in_schema=False)
async def not_found(path: str) -> JSONResponse:
    return JSONResponse({"error": "not found"}, status_code=404)


# The built React app, when there is one. In development Vite serves it.
if (ROOT / "frontend" / "dist").is_dir():
    app.mount("/", StaticFiles(directory=ROOT / "frontend" / "dist", html=True), name="app")
