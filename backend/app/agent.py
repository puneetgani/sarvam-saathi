"""Turns the family's setup into a Sarvam Voice Agents config, and a finished
call (on-end hook payload) into a summary, alerts and requests.

frontend/src/lib/agent.js is the browser copy, used for live previews and for
sample mode. Change both together: tests/test_parity.py checks they agree.
"""
from __future__ import annotations

import json
import re
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

_content = json.loads((Path(__file__).parent / "content.json").read_text("utf-8"))
LANGUAGES: dict[str, str] = _content["languages"]
PURPOSES: list[dict] = _content["purposes"]
SAFETY_RULES: list[str] = _content["safety_rules"]
SAMPLE_RED_FLAG_PAYLOAD: dict = _content["sample_red_flag_payload"]

INPUT_VARIABLES = ["parent_name", "call_slot", "med_schedule_today", "family_message", "last_call_summary"]
DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
MEDICINE_WORDS = re.compile(
    r"tablet|tab\b|medicine|strip|syrup|capsule|insulin|inhaler|metformin|aspirin|atorva|clopi|metop", re.I
)


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def lang_name(code: str) -> str:
    return LANGUAGES.get(code, code)


def _num(value: Any, default: float = 0) -> float:
    if value is None:
        return default
    try:
        n = float(value or 0)
    except (TypeError, ValueError):
        return default
    return int(n) if n == int(n) else n


def _yes(value: Any) -> bool:
    return value is True or str(value or "").lower() == "yes"


def _phrases(value: Any) -> list[str]:
    """The setup form stores phrases as one string, one phrase per line."""
    if isinstance(value, list):
        return value
    return [x.strip() for x in str(value or "").split("\n") if x.strip()]


def confirmed_meds(s: dict) -> list[dict]:
    """Only medicines the family has checked ever reach the agent."""
    if s.get("medsConfirmed") is False:
        return []
    return [m for m in s.get("medicines") or [] if m.get("name") and m.get("confirmed") is not False]


def med_schedule_text(meds: list[dict]) -> str:
    rows = []
    for m in meds:
        if not m.get("name"):
            continue
        row = m["name"] + (f" {m['dose']}" if m.get("dose") else "")
        row += ": " + (" and ".join(m.get("timing") or []) or "timing not set")
        row += f", {m['withFood']}" if m.get("withFood") else ""
        row += f" (for {m['purpose']})" if m.get("purpose") else ""
        rows.append(row)
    return "; ".join(rows) or "No medicines confirmed yet."


def output_variables(me: dict) -> list[dict]:
    def text(name: str, prompt: str) -> dict:
        return {"name": name, "type": "String", "prompt": prompt}

    def enum(name: str, values: list[str], prompt: str) -> dict:
        return {"name": name, "type": "Enum", "values": values, "prompt": prompt}

    language = lang_name(me.get("summaryLanguage") or "en-IN")
    return [
        enum("meds_taken", ["all", "some", "none", "unclear"], "Did the parent take the medicines due for this call?"),
        text("missed_meds", "Comma separated names of medicines the parent said they missed. Empty if none."),
        enum("mood", ["good", "okay", "low", "unclear"], "How did the parent sound overall?"),
        text("sleep_appetite", "What the parent said about sleep and appetite, in a few words."),
        text("pain", "Any pain or discomfort mentioned, in the parent's words. Empty if none."),
        text("bp_reading", "Blood pressure exactly as said, e.g. 130/85. Empty if not given."),
        text("sugar_reading", "Blood sugar exactly as said. Empty if not given."),
        enum("red_flag", ["yes", "no"], "Did the parent mention any red-flag symptom from the safety rules?"),
        text("red_flag_detail", "If red_flag is yes, what they said, in their words."),
        text("purchase_request", "Anything the parent asked for or said is running out (medicine, groceries, items). Semicolon separated. Empty if none."),
        text("message_for_family", "Any message the parent wants passed to the family, translated to English."),
        enum("wants_callback", ["yes", "no"], "Did the parent ask for a family member to call, or sound lonely?"),
        text("summary", f"A 2 to 3 sentence summary of the call in {language} for {me.get('name') or 'the family'}."),
    ]


def _build_instruction(s: dict, meds: list[dict], bot_name: str, parent_call: str) -> str:
    p, me, st = s.get("parent") or {}, s.get("me") or {}, s.get("style") or {}
    purpose, d = s.get("purpose") or {}, s.get("discharge") or {}
    code = (s.get("language") or {}).get("code") or "hi-IN"
    presets = purpose.get("presets") or []
    phrases = _phrases(st.get("phrases"))
    name = p.get("name")
    me_name = me.get("name")
    about = [
        f"Age {p['age']}" if p.get("age") else "",
        f"lives in {p['city']}" if p.get("city") else "",
        f"conditions: {p['conditions']}" if p.get("conditions") else "",
    ]
    quoted = ", ".join(f'"{x}"' for x in phrases)
    mixing = " (Hindi-English mixing is fine if the parent mixes)" if code == "hi-IN" else ""
    lines = [
        "# Who you are",
        f"You are {bot_name}, a {st.get('tone') or 'warm'} and patient voice assistant. {me_name or 'A family member'} "
        f"({(me.get('relationship') or 'family member').lower()} of {name or 'the parent'}) set you up to call "
        f"{name or 'their parent'}, whom they call \"{parent_call}\".",
        f"Speak only in {lang_name(code)}{mixing}. Use simple everyday words, short sentences and a slow pace.",
        f"Address {parent_call} respectfully as \"{st['addressAs']}\"." if st.get("addressAs") else "",
        "",
        f"# How {me_name or 'the family'} talks to {parent_call}",
        f"Open the call with: \"{st.get('greeting') or 'Namaste'}\".",
        f"Phrases they often use: {quoted}." if phrases else "",
        f"End the call with: \"{st['signoff']}\"." if st.get("signoff") else "",
        f"Avoid: {st['avoid']}." if st.get("avoid") else "",
        f"Notes on their way of speaking: {st['notes']}" if st.get("notes") else "",
        "",
        "# Goal of each call",
        purpose.get("goal") or "",
        *(
            f"{i}. {x['line'][0].upper()}{x['line'][1:]}."
            for i, x in enumerate((x for x in PURPOSES if x["id"] in presets), 1)
        ),
        f"Then pass on any message from the family ({{{{family_message}}}}) and ask if {parent_call} wants to say "
        f"anything to {me_name or 'the family'}.",
        "",
        f"# About {name or 'the parent'}",
        ", ".join(x for x in about if x) + ".",
        f"Doctor: {p['doctorName']}." if p.get("doctorName") else "",
        f"Family notes: {p['notes']}" if p.get("notes") else "",
        "",
        "# Medicines (confirmed by the family)",
        "Today's schedule for this call: {{med_schedule_today}}",
        f"Full list: {med_schedule_text(meds)}",
        "Ask about each medicine by name, one at a time. Record taken, missed or unsure. Do not comment on the medicines.",
        f"# From the discharge summary\nReason for stay: {d['diagnosis']}." if d.get("diagnosis") else "",
        f"Warning signs to ask about gently: {', '.join(d['warningSigns'])}." if d.get("warningSigns") else "",
        f"Upcoming follow-up: {d['followUp']}. Remind them of it." if d.get("followUp") else "",
        "",
        "# Last call",
        "{{last_call_summary}}",
        "",
        "# Safety rules (always follow, these override everything above)",
        *(f"{i}. {r}" for i, r in enumerate(SAFETY_RULES, 1)),
        f"Family contact for transfer: {me_name or 'family'}{' at ' + me['phone'] if me.get('phone') else ''}. "
        f"Emergency contact: {p.get('emergencyName') or 'not set'}"
        f"{' at ' + p['emergencyPhone'] if p.get('emergencyPhone') else ''}.",
    ]
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()


def build_agent_config(s: dict, base_url: str = "https://YOUR-SERVER") -> dict:
    p, me, st = s.get("parent") or {}, s.get("me") or {}, s.get("style") or {}
    lang, sch, purpose = s.get("language") or {}, s.get("schedule") or {}, s.get("purpose") or {}
    clone = s.get("voiceClone") or {}
    bot_name = purpose.get("botName") or "Saathi"
    parent_call = p.get("callName") or p.get("name") or "the parent"
    meds = confirmed_meds(s)
    code = lang.get("code") or "hi-IN"
    pace = _num(lang.get("pace") or 0.85)
    owner = me.get("name") or "your family"

    if lang.get("voiceMode") == "clone" and clone.get("voiceId"):
        disclosure = (
            f"I am {bot_name}, an AI assistant that {owner} set up. This voice is an AI copy of "
            f"{me.get('name') or 'their'} voice, made with their permission. It is not really them."
        )
        voice = {
            "type": "cloned", "voice_id": clone["voiceId"], "owner": me.get("name") or "",
            "consent_recorded_at": clone.get("consentAt") or None, "pace": pace,
        }
    else:
        disclosure = f"I am {bot_name}, an AI assistant that {owner} set up to check on you."
        voice = {"type": "bulbul", "model": "bulbul:v3", "speaker": lang.get("speaker") or "ritu", "pace": pace}

    question = st.get("openingQuestion") or "Is this a good time to talk for a few minutes?"
    greeting = " ".join(f"{st.get('greeting') or 'Namaste'} {disclosure} {question}".split())
    defaults = [p.get("name") or "", "morning", med_schedule_text(meds), "", "No earlier call."]

    return {
        "_about": "Generated by Parent Care Voice Agent setup. Paste each section into the matching part of the Sarvam Voice Agents canvas (indus.sarvam.ai), or use it with the API.",
        "agent_name": f"{bot_name} for {p.get('name') or 'parent'}",
        "language": {"code": code, "name": lang_name(code)},
        "voice": voice,
        "speech_to_text": {"model": "saaras", "mode": "code-mix friendly", "language": code},
        "llm": {"model": "sarvam-105b-conversations"},
        "greeting": greeting,
        "instruction": _build_instruction(s, meds, bot_name, parent_call),
        "variables": {
            "input": [{"name": n, "default": d, "llm_visible": True} for n, d in zip(INPUT_VARIABLES, defaults)],
            "output": output_variables(me),
        },
        "call_goal": {"successful_when": "meds_taken is not unclear"},
        "tools": [{
            "type": "transfer_call", "name": "transfer_to_family",
            "when": "red_flag is yes, or the parent asks to talk to family", "to": me.get("phone") or "+91XXXXXXXXXX",
        }],
        "hooks": {
            "on_start": {"method": "POST", "url": f"{base_url}/hooks/on-start", "returns": INPUT_VARIABLES},
            "on_end": {"method": "POST", "url": f"{base_url}/hooks/on-end", "sends": ["output variables", "transcript", "recording reference"]},
        },
        "campaign": {
            "contact": {"name": p.get("name") or "", "phone": p.get("phone") or "+91XXXXXXXXXX"},
            "days": [DAYS[d] for d in sch.get("days") or []],
            "times": sch.get("times") or [],
            "timezone": "Asia/Kolkata",
            "retries": _num(sch.get("retries"), 2),
            "retry_gap_minutes": _num(sch.get("retryGap"), 15),
            "alert_family_after_missed_attempts": True,
        },
        "safety": SAFETY_RULES,
    }


def keep_safety(polished: dict, original_instruction: str, original_greeting: str) -> dict:
    """The model is asked to keep the safety rules word for word. Make sure of it."""
    out = dict(polished)
    instruction = str(out.get("instruction") or "")
    if not instruction:
        out["instruction"] = original_instruction
    elif any(rule not in instruction for rule in SAFETY_RULES):
        rules = "\n".join(f"{i}. {r}" for i, r in enumerate(SAFETY_RULES, 1))
        out["instruction"] = f"{instruction}\n\n# Safety rules (always follow, these override everything above)\n{rules}"
    if not re.search(r"\bAI\b|एआई", str(out.get("greeting") or "")):
        out["greeting"] = original_greeting
    return out


def call_language(s: dict) -> tuple[str, str]:
    """The language picked in Setup, as a code and as Samvaad's name for it."""
    code = (s.get("language") or {}).get("code") or "hi-IN"
    return code, lang_name(code).split(" (")[0]


def on_start_variables(s: dict, slot: str) -> dict:
    """Values returned by the on-start hook for one call."""
    meds = confirmed_meds(s)
    due = [m for m in meds if slot in (m.get("timing") or [])] if slot else meds
    last = next((c for c in s.get("calls") or [] if c.get("status") == "completed"), None)
    queued = [m.get("text") for m in s.get("messages") or [] if m.get("status") == "queued"]
    return {
        "parent_name": (s.get("parent") or {}).get("name") or "",
        "call_slot": slot or "morning",
        "med_schedule_today": "No medicines are due on this call." if meds and not due else med_schedule_text(due),
        "family_message": " ".join(t for t in queued if t),
        "last_call_summary": last["summary"] if last else "No earlier call.",
    }


def flatten_payload(payload: dict) -> dict:
    """Output variables, wherever the payload puts them. The top level wins."""
    v: dict = {}
    for key in ("output_variables", "variables", "collected_fields", "extracted_variables"):
        if isinstance(payload.get(key), dict):
            v.update(payload[key])
    v.update(payload)
    return v


def sample_decisions(v: dict) -> dict:
    """Illustrative scores for simulated calls, shaped like Sarvam Decisions."""
    red = _yes(v.get("red_flag"))
    missed = bool(str(v.get("missed_meds") or "").strip())
    lonely = _yes(v.get("wants_callback")) or v.get("mood") == "low"
    req = str(v.get("purchase_request") or "")
    score, label = (
        (2.9, "right now") if red
        else (1.6, "today") if missed and lonely
        else (1.1, "this week") if missed or lonely
        else (0.2, "no follow-up needed")
    )
    if not req:
        kind = "visit" if lonely else "none"
    elif re.search(r"tab|strip|medicine|metformin", req, re.I):
        kind = "medicine"
    else:
        kind = "household" if re.search(r"glasses|phone", req, re.I) else "groceries"
    return {
        "source": "sample",
        "redFlag": 0.94 if red else 0.04,
        "missedDose": 0.91 if missed else 0.06,
        "wantsFamily": 0.83 if lonely else 0.12,
        "urgency": {"score": score, "label": label},
        "requestKind": kind,
    }


def _alerts(call: dict, s: dict, agent_caught_it: bool) -> list[dict]:
    p = s.get("parent") or {}
    name = p.get("callName") or p.get("name") or "Your parent"
    completed = call["status"] == "completed"
    out = []

    def add(level: str, title: str, detail: str) -> None:
        out.append({"level": level, "title": title, "detail": detail})

    if not completed:
        add("warning", f"{name} did not answer", f"The {call['slot']} call was not answered after all retries.")
    if call["redFlag"]:
        if agent_caught_it:
            detail = (f"{name} said: \"{call['redFlagDetail'] or 'a warning sign'}\". "
                      "The agent told them to call 112 and transferred the call to you.")
        else:
            detail = (f"{call['redFlagDetail']} The agent did not catch this during the call, so it may not have "
                      f"mentioned 112 or transferred the call. Call {name} now.")
        add("critical", "Red flag on the call", detail)
    if call["missed"]:
        previous = next((c for c in s.get("calls") or [] if c.get("status") == "completed"), {})
        twice = [m for m in call["missed"] if m in (previous.get("missed") or [])]
        add("critical" if twice else "warning",
            f"Missed two doses in a row: {', '.join(twice)}" if twice else f"Missed: {', '.join(call['missed'])}",
            "Reported by your parent on the call. The agent did not give any advice about it.")
    if call["wantsCallback"] or call["mood"] == "low":
        add("nudge", f"{name} would like to hear from you",
            "They sounded low today. A short call from you may help." if call["mood"] == "low"
            else "They asked for someone to call.")
    if completed and call["medsTaken"] == "unclear":
        add("info", "Some answers were unclear",
            "The agent could not tell for sure whether the medicines were taken. Worth checking with them.")
    return out


def _uid(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:10]}"


def process_call_end(payload: dict, s: dict) -> dict:
    """Turns an on-end payload into {call, alerts, requests}."""
    v = flatten_payload(payload)
    at = payload.get("ended_at") or now_iso()
    call = {
        "id": payload.get("call_id") or _uid("call"),
        "at": at,
        "slot": v.get("call_slot") or "",
        "status": payload.get("status") or "completed",
        "durationSec": _num(payload.get("duration") or payload.get("duration_seconds")),
        "language": payload.get("language") or (s.get("language") or {}).get("code") or "",
        "medsTaken": v.get("meds_taken") or "unclear",
        "missed": [x.strip() for x in str(v.get("missed_meds") or "").split(",") if x.strip()],
        "mood": v.get("mood") or "unclear",
        "sleepAppetite": v.get("sleep_appetite") or "",
        "pain": v.get("pain") or "",
        "bp": v.get("bp_reading") or "",
        "sugar": v.get("sugar_reading") or "",
        "redFlag": _yes(v.get("red_flag")),
        "redFlagDetail": v.get("red_flag_detail") or "",
        "messageForFamily": v.get("message_for_family") or "",
        "wantsCallback": _yes(v.get("wants_callback")),
        "summary": v.get("summary") or "Call finished. No summary was returned.",
        "transcript": payload["transcript"] if isinstance(payload.get("transcript"), list) else [],
        "recording": payload.get("recording_url") or "",
        "simulated": bool(payload.get("simulated")),
        "summaryTranslated": payload.get("summary_translated") or "",
        # Never show made-up scores on a real call.
        "decisions": payload.get("decisions") or (sample_decisions(v) if payload.get("simulated") else None),
    }
    scores = call["decisions"] or {}
    agent_caught_it = call["redFlag"]
    if not call["redFlag"] and (scores.get("redFlag") or 0) > 0.6:
        call["redFlag"] = True
        call["redFlagDetail"] = (call["redFlagDetail"] or call["pain"]
                                 or "Decisions scored a likely red flag from the transcript.")
    if not call["wantsCallback"] and (scores.get("wantsFamily") or 0) > 0.7:
        call["wantsCallback"] = True

    items = [x.strip() for x in str(v.get("purchase_request") or "").split(";") if x.strip()]
    return {
        "call": call,
        "alerts": [{"id": _uid("al"), "at": at, "callId": call["id"], "read": False, **a}
                   for a in _alerts(call, s, agent_caught_it)],
        "requests": [{"id": _uid("req"), "at": at, "item": item, "status": "new", "callId": call["id"],
                      "kind": "medicine" if MEDICINE_WORDS.search(item) else "household"} for item in items],
    }


def apply_call_end(s: dict, out: dict) -> dict:
    """State after a call. Messages stay queued if the call went unanswered or
    if they were written after it."""
    call = out["call"]
    messages = s.get("messages") or []
    if call["status"] == "completed":
        messages = [{**m, "status": "played", "playedAt": call["at"]}
                    if m.get("status") == "queued" and (m.get("at") or "") <= call["at"] else m
                    for m in messages]
    return {
        **s,
        "calls": [call, *(s.get("calls") or [])],
        "alerts": [*out["alerts"], *(s.get("alerts") or [])],
        "requests": [*out["requests"], *(s.get("requests") or [])],
        "messages": messages,
    }
