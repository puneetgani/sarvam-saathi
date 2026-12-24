"""Real phone calls through Sarvam Voice Agents (Samvaad): places a call from
the agent built at indus.sarvam.ai/samvaad, and reads back how calls went.
API: https://docs.sarvam.ai/api-reference/conversations"""
from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone
from typing import Any

import httpx

from .agent import now_iso
from .sarvam import ApiError

BASE_URL = "https://apps.sarvam.ai/api"
IST = timezone(timedelta(hours=5, minutes=30))
MIC_TEST_USER = "saathi-mic-test"  # talk_to_agent.py; never recorded as a call
NOT_CONNECTED = {"no_answer": "The call was not answered.", "busy": "The line was busy."}


def parse_time(value: Any) -> datetime | None:
    """Sarvam sends some times without an offset. Those are UTC."""
    try:
        t = datetime.fromisoformat(str(value or "").replace("Z", "+00:00"))
    except ValueError:
        return None
    return t if t.tzinfo else t.replace(tzinfo=timezone.utc)


def to_iso(value: Any) -> str:
    t = parse_time(value)
    if not t:
        return now_iso()
    return t.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def slot_at(t: datetime) -> str:
    hour = t.astimezone(IST).hour
    return "morning" if hour < 12 else "afternoon" if hour < 16 else "evening" if hour < 19 else "night"


def to_e164(phone: Any) -> str:
    """Indian numbers may be typed without +91. Others need their country code."""
    raw = str(phone or "").strip()
    digits = re.sub(r"\D", "", raw)
    if not digits:
        raise ApiError(400, "Add your parent's phone number in Setup first.")
    if digits[-10:].startswith("900000000"):
        raise ApiError(400, "That is still the sample phone number. Put your parent's real number in Setup.")
    if raw.startswith("+") and 8 <= len(digits) <= 15:
        return f"+{digits}"
    local = digits[1:] if len(digits) == 11 and digits.startswith("0") else digits
    if len(local) == 10:
        return f"+91{local}"
    if len(local) == 12 and local.startswith("91"):
        return f"+{local}"
    raise ApiError(400, "Your parent's phone number does not look right. Use the form +91 98765 43210.")


class Samvaad:
    def __init__(self, http: httpx.AsyncClient, settings: dict[str, str]):
        self.http, self.settings = http, settings

    @property
    def missing(self) -> list[str]:
        """Settings still needed before a call can be placed."""
        return [name for name, value in self.settings.items() if not value]

    @property
    def can_read(self) -> bool:
        return all(self.settings[k] for k in ("SARVAM_AGENTS_KEY", "SARVAM_ORG_ID", "SARVAM_WORKSPACE_ID", "SARVAM_AGENT_ID"))

    async def _request(self, method: str, path: str, **kwargs: Any) -> dict:
        try:
            r = await self.http.request(
                method, BASE_URL + path, headers={"X-API-Key": self.settings["SARVAM_AGENTS_KEY"]}, **kwargs)
        except httpx.TimeoutException:
            raise ApiError(504, "Sarvam took too long to answer. Check the call log in Samvaad before trying again.")
        except (httpx.HTTPError, UnicodeEncodeError):
            raise ApiError(502, "Could not reach Sarvam Voice Agents.")
        try:
            data = r.json()
        except ValueError:
            data = None
        if r.status_code in (401, 403):
            raise ApiError(r.status_code, "Sarvam Voice Agents refused the key. Check SARVAM_AGENTS_KEY and the organisation and workspace IDs in .env.", data)
        if r.is_error or not isinstance(data, dict):
            raise ApiError(r.status_code if r.is_error else 502, f"Sarvam Voice Agents: {_reason(data) or f'error {r.status_code}'}", data)
        return data

    async def place_call(self, phone: str, variables: dict, language: str, opening: str = "") -> str:
        """language is Sarvam's name for it, such as Hindi. Without an opening
        line, the agent uses the greeting saved in Samvaad."""
        s = self.settings
        overrides = {"initial_language_name": language, **({"initial_bot_message": opening} if opening else {})}
        if not s["SARVAM_AGENT_VERSION"].isdigit():
            raise ApiError(400, "SARVAM_AGENT_VERSION in .env must be a whole number, such as 1.")
        r = await self._request("POST", f"/outbounds/v1/orgs/{s['SARVAM_ORG_ID']}/workspaces/{s['SARVAM_WORKSPACE_ID']}/outbounds", json={
            "app_config": {
                "app_id": s["SARVAM_AGENT_ID"], "app_version": int(s["SARVAM_AGENT_VERSION"]),
                "connection_config": {"connection_id": s["SARVAM_CONNECTION_ID"],
                                      "agent_phone_number": s["SARVAM_AGENT_PHONE"]},
                "agent_variables": variables, "app_overrides": overrides,
            },
            "user_config": {"user_phone_number": phone},
        })
        return str(r.get("attempt_id") or "")

    def _analytics(self, rest: str) -> str:
        s = self.settings
        return f"/analytics/v1/{s['SARVAM_ORG_ID']}/{s['SARVAM_WORKSPACE_ID']}/{s['SARVAM_AGENT_ID']}/{rest}"

    async def attempts(self, since: datetime) -> list[dict]:
        """Calls since then, oldest first, without dashboard and microphone tests."""
        r = await self._request("GET", self._analytics("attempts"), params={
            "start_datetime": since.isoformat(), "end_datetime": datetime.now(timezone.utc).isoformat(),
            "sort_by": "attempted_at", "limit": 1000})
        return [a for a in r.get("items") or [] if a.get("attempt_id") and str(a.get("is_debug_call")) != "1"
                and a.get("user_identifier") != MIC_TEST_USER]

    async def transcript(self, interaction_id: str) -> list[dict]:
        r = await self._request("GET", self._analytics(f"transcripts/{interaction_id}"))
        return r.get("messages") or []


def _reason(data: Any) -> str:
    detail = data.get("detail") or data.get("message") or data.get("error") if isinstance(data, dict) else None
    if isinstance(detail, list):
        return "; ".join(str(d.get("msg") if isinstance(d, dict) else d) for d in detail)
    if isinstance(detail, dict):
        # The message is only "(404) Not Found". What went wrong is in data.details.
        more = detail.get("data")
        return str((more.get("details") if isinstance(more, dict) else None) or detail.get("message") or detail)
    return str(detail or "")


def _status(a: dict) -> str:
    return str(a.get("connectivity_status") or a.get("status") or "").lower()


def _variables(a: dict) -> dict:
    return {**(a.get("agent_variables") or a.get("final_agent_variables") or {}), **(a.get("output_agent_variables") or {})}


def will_retry(a: dict) -> bool:
    """True for an unanswered call that a campaign is going to try again."""
    upcoming = str(a.get("next_action_status") or "").lower()
    return _status(a) != "connected" and ("retry" in upcoming or "reschedule" in upcoming)


def is_final(a: dict, now: datetime) -> bool:
    """False while a call is running, will be retried, or has no answers yet."""
    if _status(a) == "connected":
        if not a.get("end_datetime"):
            return False
        ended = parse_time(a["end_datetime"])
        return bool(_variables(a).get("meds_taken")) or (ended is not None and now - ended > timedelta(minutes=5))
    return _status(a) in ("no_answer", "busy", "failed") and not will_retry(a)


def call_from_attempt(a: dict, transcript: list[dict] | None = None) -> dict:
    """One Sarvam call attempt (from analytics or a webhook) as an on-end payload."""
    status = _status(a)
    at = to_iso(a.get("start_datetime") or a.get("attempted_at") or a.get("executed_at"))
    turns = transcript or a.get("interaction_transcript") or []
    out = {
        "call_id": a["attempt_id"], "ended_at": at, "call_slot": slot_at(parse_time(at)),
        "status": "completed" if status == "connected" else status or "failed",
        "duration": a.get("duration_in_seconds") or a.get("duration") or 0,
        "recording_url": a.get("audio_url") or "",
        "output_variables": _variables(a),
        "transcript": [{"role": "parent" if t.get("role") == "user" else "agent",
                        "text": t.get("content") or t.get("en_text") or t.get("text") or ""} for t in turns],
    }
    if a.get("ended_by") == "VOICEMAIL":
        out.update(status="voicemail", summary="The call went to voicemail.")
    elif status != "connected":
        out["summary"] = NOT_CONNECTED.get(status) or f"Sarvam could not connect the call: {a.get('failure_reason') or 'no reason given'}."
    return out
