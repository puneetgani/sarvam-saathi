"""Calls to Sarvam's APIs. The key is passed in per request and never stored."""
from __future__ import annotations

import asyncio
import base64
import binascii
import json
import logging
import re
from typing import Any

import httpx

log = logging.getLogger("saathi.sarvam")
BASE_URL = "https://api.sarvam.ai"


class ApiError(Exception):
    def __init__(self, status: int, message: str, detail: Any = None):
        super().__init__(message)
        self.status, self.message, self.detail = status, message, detail


def decode_base64(value: Any) -> bytes:
    try:
        data = base64.b64decode(re.sub(r"^data:[^,]+,", "", str(value or "")), validate=True)
    except (binascii.Error, ValueError):
        raise ApiError(400, "The file could not be read.")
    if not data:
        raise ApiError(400, "No file was sent.")
    return data


def collect_text(x: Any) -> list[str]:
    """Text out of Document AI results, whatever their exact shape."""
    if isinstance(x, list):
        return [t for y in x for t in collect_text(y)]
    if not isinstance(x, dict):
        return []
    out = []
    for k, v in x.items():
        if k in ("text", "content", "markdown") and isinstance(v, str):
            out.append(v)
        else:
            out += collect_text(v)
    return out


EXTRACT = """You read Indian prescriptions and hospital discharge summaries. Return only JSON:
{"medicines":[{"name":"","dose":"","timing":["morning"|"afternoon"|"evening"|"night"],"withFood":"","purpose":""}],
 "discharge":{"diagnosis":"","warningSigns":[""],"followUp":""}}
Read 1-0-1 style as morning-afternoon-night. Copy names and doses exactly. Leave a field empty if it is not written. Do not add advice."""

SUMMARISE = """Summarise a check-in call between an AI agent and an elderly parent for their family. Report only what was said, no medical advice. Return only JSON {"summary":"2-3 sentences in English"}."""

DECISIONS = {
    "red_flag": {"type": "noul", "instructions": "Did the parent describe a medical red flag: chest pain or heaviness, breathlessness, fainting, a fall, sudden confusion, slurred speech, one-sided weakness, heavy bleeding, or an emergency?"},
    "missed_dose": {"type": "noul", "instructions": "Did the parent say they missed or skipped any medicine?"},
    "wants_family": {"type": "noul", "instructions": "Does the parent sound lonely or want a family member to call or visit?"},
    "urgency": {"type": "score", "instructions": "How soon should the family follow up?", "criteria": ["no follow-up needed", "this week", "today", "right now"]},
    "request_kind": {"type": "choice", "instructions": "What kind of request did the parent make, if any?", "criteria": {"none": "No request", "medicine": "A medicine refill or medical supply", "groceries": "Food or groceries", "household": "Household item, glasses, phone, other things", "visit": "Wants a visit or a call"}},
}


class Sarvam:
    def __init__(self, http: httpx.AsyncClient, key: str):
        self.http, self.key = http, key

    async def request(self, method: str, path: str, **kwargs: Any) -> dict:
        if not self.key:
            raise ApiError(503, "No SARVAM_API_KEY set on the server. Running on sample data.")
        try:
            r = await self.http.request(method, BASE_URL + path, headers={"api-subscription-key": self.key}, **kwargs)
        except httpx.TimeoutException:
            raise ApiError(504, "Sarvam took too long to answer.")
        except (httpx.HTTPError, UnicodeEncodeError):
            raise ApiError(502, "Could not reach Sarvam.")
        try:
            data = r.json()
        except ValueError:
            data = {"raw": r.text}
        if not isinstance(data, dict):
            data = {"data": data}
        if r.is_error:
            error = data.get("error")
            message = (error.get("message") if isinstance(error, dict) else None) or data.get("message")
            raise ApiError(r.status_code, message or f"Sarvam returned {r.status_code}", data)
        return data

    async def chat_json(self, system: str, user: str) -> dict:
        r = await self.request("POST", "/v2/chat/completions", json={
            "model": "sarvam-105b", "temperature": 0.1,
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}]})
        try:
            text = r["choices"][0]["message"]["content"] or ""
            match = re.search(r"\{.*\}", text, re.S)
            out = json.loads(match.group(0)) if match else None
        except (KeyError, IndexError, TypeError, ValueError):
            out = None
        if not isinstance(out, dict):
            raise ApiError(502, "Sarvam 105B did not return the expected format. Try again.")
        return out

    async def check_key(self) -> None:
        # Cheapest real call we know of: a tiny chat completion.
        await self.request("POST", "/v2/chat/completions", json={
            "model": "sarvam-105b", "max_tokens": 5, "messages": [{"role": "user", "content": "Say ok"}]})

    async def parse_document(self, file_base64: str, filename: str, mime: str, language: str) -> str:
        job = await self.request(
            "POST", "/doc-ai/v1/job/parse",
            files={"file": (filename, decode_base64(file_base64), mime)},
            data={"language": language, "output_format": "md"})
        job_id = job.get("job_id")
        if not job_id:
            raise ApiError(502, "Sarvam Vision did not start reading the document.", job)
        for _ in range(40):
            await asyncio.sleep(2)
            status = await self.request("GET", f"/doc-ai/v1/job/{job_id}/status")
            state = str(status.get("status") or status.get("job_state") or "").lower()
            if state in ("completed", "partially_completed"):
                break
            if state in ("failed", "rejected"):
                raise ApiError(422, "Sarvam Vision could not read this document.", status)
        else:
            raise ApiError(504, "Sarvam Vision is still reading this document. Try again in a minute.")
        text = "\n".join(collect_text(await self.request("GET", f"/doc-ai/v1/job/{job_id}/results"))).strip()
        if not text:
            raise ApiError(422, "Sarvam Vision found no text in this document.")
        return text

    async def tts(self, text: str, language: str, pace: float, speaker: str, voice_id: str | None) -> str | None:
        if voice_id:
            fields = {"voice_id": voice_id, "text": text[:1000], "language_code": language, "pace": str(pace)}
            r = await self.request("POST", "/voices/clone", files={k: (None, v) for k, v in fields.items()})
            return r.get("audio_b64") or r.get("audio")
        r = await self.request("POST", "/text-to-speech", json={
            "text": text[:2500], "language_code": language, "model": "bulbul:v3", "speaker": speaker, "pace": pace})
        return (r.get("audios") or [None])[0]

    async def create_voice(self, audio_base64: str, name: str, language: str) -> dict:
        r = await self.request(
            "POST", "/voices/create", files={"file": ("my-voice.wav", decode_base64(audio_base64), "audio/wav")},
            data={"name": name[:100], "language": language, "style": "conversational"})
        data = r.get("data") or {}
        if not data.get("voice_id"):
            raise ApiError(502, "Sarvam did not return a voice.", r)
        return {"voiceId": data["voice_id"], "referenceText": data.get("reference_text")}

    async def stt(self, audio_base64: str, mime: str, mode: str, language: str) -> dict:
        r = await self.request(
            "POST", "/speech-to-text", files={"file": ("audio.wav", decode_base64(audio_base64), mime)},
            data={"model": "saaras:v4", "mode": mode, "language_code": language})
        return {"transcript": r.get("transcript") or "", "language": r.get("language_code")}

    async def translate(self, text: str, source: str, target: str, mode: str = "modern-colloquial") -> str:
        if not text:
            return ""
        r = await self.request("POST", "/translate", json={
            "input": text[:1000], "source_language_code": source, "target_language_code": target,
            "model": "mayura:v1", "mode": mode})
        return r.get("translated_text") or ""

    async def transliterate(self, text: str, source: str, target: str) -> str:
        r = await self.request("POST", "/transliterate", json={
            "input": text[:1000], "source_language_code": source, "target_language_code": target, "spoken_form": False})
        return r.get("transliterated_text") or ""

    async def identify_language(self, text: str) -> dict:
        r = await self.request("POST", "/text-lid", json={"input": text[:1000]})
        return {"language": r.get("language_code") or r.get("language"), "script": r.get("script_code") or r.get("script")}

    async def decide(self, state: dict) -> dict:
        r = await self.request("POST", "/v2/systemone", json={
            "model": "sarvam-prism", "state": state, "questions": DECISIONS})
        a = r.get("answers") or {}
        urgency = a.get("urgency") or {}
        score = urgency.get("score")
        return {
            "source": "sarvam-prism",
            "redFlag": (a.get("red_flag") or {}).get("noul"),
            "missedDose": (a.get("missed_dose") or {}).get("noul"),
            "wantsFamily": (a.get("wants_family") or {}).get("noul"),
            "urgency": None if score is None else {
                "score": score, "label": (urgency.get("legend") or {}).get(str(round(score)))},
            "requestKind": (a.get("request_kind") or {}).get("choice"),
        }

