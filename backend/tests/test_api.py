import json

import httpx
import pytest
from fastapi.testclient import TestClient

from app import main
from app.agent import SAFETY_RULES, keep_safety
from app.store import Store


@pytest.fixture
def client(tmp_path, monkeypatch):
    for name in ("HOOK_SECRET", "PUBLIC_URL", "ALLOW_REMOTE_API", "SARVAM_API_KEY", *main.CALL_SETTINGS):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr(main, "store", Store(tmp_path / "store.json"))
    with TestClient(main.app, base_url="http://localhost") as c:
        yield c


def fake_sarvam(monkeypatch, handler):
    """Answer Sarvam requests locally. Returns the list of paths asked for."""
    seen = []

    def handle(request):
        seen.append(request)
        return handler(request)

    monkeypatch.setattr(main.app.state, "http", httpx.AsyncClient(transport=httpx.MockTransport(handle)))
    monkeypatch.setenv("SARVAM_API_KEY", "test-key")
    return seen


SETUP = {
    "purpose": {"presets": ["meds"]}, "parent": {"callName": "Ma"}, "me": {"summaryLanguage": "hi-IN"},
    "medicines": [{"name": "Aspirin", "dose": "75 mg", "timing": ["morning"]}], "medsConfirmed": True,
    "messages": [{"id": "m1", "status": "queued", "text": "Hello Ma"}],
}


def test_sarvam_routes_need_a_key(client):
    for path in ("check-key", "tts", "translate", "transliterate", "lid", "decide", "stt", "agent/polish",
                 "summarize", "documents/parse", "voice/create"):
        body = {"text": "x", "instruction": "x", "greeting": "x", "audioBase64": "YQ==", "fileBase64": "YQ==", "consent": True}
        assert client.post(f"/api/{path}", json=body).status_code == 503, path


def test_voice_clone_needs_consent(client, monkeypatch):
    seen = fake_sarvam(monkeypatch, lambda r: httpx.Response(200, json={"data": {"voice_id": "v"}}))
    assert client.post("/api/voice/create", json={"audioBase64": "YQ=="}).status_code == 400
    assert not seen
    assert client.post("/api/voice/create", json={"audioBase64": "YQ==", "consent": True}).json()["voiceId"] == "v"


def test_on_start_only_lists_confirmed_medicines_due_now(client):
    client.put("/api/state", json=SETUP)
    ask = lambda slot: client.post("/hooks/on-start", json={"call_slot": slot}).json()["med_schedule_today"]
    assert "Aspirin 75 mg" in ask("morning")
    assert "Aspirin" not in ask("night")
    client.put("/api/state", json={**SETUP, "medsConfirmed": False})
    assert "Aspirin" not in ask("morning")


def test_stale_browser_save_keeps_calls_from_hooks(client):
    client.put("/api/state", json=SETUP)
    client.post("/api/simulate-call")
    client.put("/api/state", json={**SETUP, "parent": {"callName": "Amma"}})
    state = client.get("/api/state").json()
    assert state["parent"]["callName"] == "Amma"
    assert len(state["calls"]) == 1
    assert "critical" in {a["level"] for a in state["alerts"]}
    assert state["messages"][0]["status"] == "played"
    client.put("/api/state?replace=true", json=SETUP)
    assert not client.get("/api/state").json().get("calls")


def test_retried_hook_is_recorded_once(client):
    body = {"call_id": "abc", "output_variables": {"meds_taken": "some", "missed_meds": "Aspirin"}}
    client.post("/hooks/on-end", json=body)
    assert client.post("/hooks/on-end", json=body).json()["duplicate"]
    assert len(client.get("/api/updates").json()["alerts"]) == 1


def test_unanswered_call_keeps_message_queued(client):
    client.put("/api/state", json=SETUP)
    client.post("/hooks/on-end", json={"status": "no_answer"})
    state = client.get("/api/state").json()
    assert state["messages"][0]["status"] == "queued"
    assert [a["title"] for a in state["alerts"]] == ["Ma did not answer"]


def test_real_call_is_scored_and_translated(client, monkeypatch):
    def answer(request):
        if request.url.path == "/v2/systemone":
            return httpx.Response(200, json={"answers": {"red_flag": {"noul": 0.9}}})
        if request.url.path == "/translate":
            return httpx.Response(200, json={"translated_text": "translated"})
        return httpx.Response(200, json={"choices": [{"message": {"content": '{"summary":"She is tired."}'}}]})

    client.put("/api/state", json=SETUP)
    seen = fake_sarvam(monkeypatch, answer)
    call = client.post("/hooks/on-end", json={"variables": {"meds_taken": "all"}, "transcript": [{"role": "parent", "text": "hi"}]}).json()["call"]
    assert (call["summary"], call["summaryTranslated"], call["redFlag"]) == ("She is tired.", "translated", True)
    assert seen[0].headers["api-subscription-key"] == "test-key"


def test_call_is_kept_when_sarvam_fails(client, monkeypatch):
    fake_sarvam(monkeypatch, lambda r: httpx.Response(500, text="down"))
    out = client.post("/hooks/on-end", json={"variables": {"red_flag": "yes"}, "transcript": "hi"}).json()
    assert out["call"]["redFlag"] and out["call"]["decisions"] is None
    assert len(client.get("/api/updates").json()["calls"]) == 1


CALLING = {"SARVAM_AGENTS_KEY": "agents-key", "SARVAM_ORG_ID": "org", "SARVAM_WORKSPACE_ID": "ws", "SARVAM_AGENT_ID": "saathi", "SARVAM_AGENT_VERSION": "2",
           "SARVAM_CONNECTION_ID": "conn", "SARVAM_AGENT_PHONE": "+918012345678"}
REAL = {**SETUP, "parent": {"callName": "Ma", "phone": "98765 43210"}, "me": {"summaryLanguage": "en-IN"}}


def calling(monkeypatch, handler):
    for name, value in CALLING.items():
        monkeypatch.setenv(name, value)
    return fake_sarvam(monkeypatch, handler)


def test_call_needs_setup_and_a_real_number(client, monkeypatch):
    client.put("/api/state", json=REAL)
    assert "SARVAM_ORG_ID" in client.post("/api/call").json()["error"]
    seen = calling(monkeypatch, lambda r: httpx.Response(200, json={"attempt_id": "a1"}))
    for phone in ("", "+91 90000 00000", "12345"):
        client.put("/api/state", json={**REAL, "parent": {"phone": phone}})
        assert client.post("/api/call").status_code == 400, phone
    assert not seen


def test_call_is_placed_by_sarvam_once(client, monkeypatch):
    client.put("/api/state", json=REAL)
    seen = calling(monkeypatch, lambda r: httpx.Response(200, json={"attempt_id": "a1"}))
    assert client.post("/api/call").json() == {"ok": True, "attemptId": "a1"}
    assert client.post("/api/call").status_code == 409
    seen = [r for r in seen if r.url.path != "/translate"]
    assert len(seen) == 1
    assert str(seen[0].url) == "https://apps.sarvam.ai/api/outbounds/v1/orgs/org/workspaces/ws/outbounds"
    assert seen[0].headers["x-api-key"] == "agents-key"
    body = json.loads(seen[0].content)
    assert body["user_config"] == {"user_phone_number": "+919876543210"}
    assert body["app_config"]["app_version"] == 2
    assert body["app_config"]["connection_config"] == {"connection_id": "conn", "agent_phone_number": "+918012345678"}
    assert body["app_config"]["agent_variables"]["family_message"] == "Hello Ma"


@pytest.mark.parametrize("code, translates, expected", [
    ("ta-IN", True, {"initial_language_name": "Tamil", "initial_bot_message": "ta-IN:Hi Ma ta-IN:I am Saathi, an AI assistant that Puneet set up to check on you."}),
    ("ta-IN", False, {"initial_language_name": "Tamil"}),
    ("en-IN", False, {"initial_language_name": "English", "initial_bot_message": "Hi Ma I am Saathi, an AI assistant that Puneet set up to check on you."}),
])
def test_call_uses_the_language_from_setup(client, monkeypatch, code, translates, expected):
    def answer(request):
        if request.url.path != "/translate":
            return httpx.Response(200, json={"attempt_id": "a1"})
        body = json.loads(request.content)
        return httpx.Response(200, json={"translated_text": f"{code}:{body['input']}"}) if translates else httpx.Response(500)

    client.put("/api/state", json={**REAL, "me": {"name": "Puneet"}, "language": {"code": code}, "style": {"greeting": "Hi Ma"}})
    seen = calling(monkeypatch, answer)
    assert client.post("/api/call").status_code == 200
    assert json.loads(seen[-1].content)["app_config"]["app_overrides"] == expected


def test_refused_call_can_be_tried_again(client, monkeypatch):
    client.put("/api/state", json=REAL)
    calling(monkeypatch, lambda r: httpx.Response(422, json={"detail": [{"msg": "bad agent"}]}))
    for _ in range(2):
        r = client.post("/api/call")
        assert (r.status_code, r.json()["error"]) == (422, "Sarvam Voice Agents: bad agent")


def test_refused_call_says_what_sarvam_could_not_find(client, monkeypatch):
    client.put("/api/state", json=REAL)
    calling(monkeypatch, lambda r: httpx.Response(404, json={"error": {
        "message": "(404) Not Found", "code": 404, "data": {"details": "Agent phone number not found"}}}))
    assert client.post("/api/call").json()["error"] == "Sarvam Voice Agents: Agent phone number not found"


def test_other_websites_cannot_place_calls(client):
    assert client.post("/api/call", headers={"origin": "https://evil.example"}).status_code == 403
    assert client.post("/api/call", headers={"origin": "null"}).status_code == 403
    assert client.post("/api/call", headers={"origin": "http://localhost:5173"}).status_code == 409


def test_finished_calls_are_read_from_sarvam(client, monkeypatch):
    done = {"connectivity_status": "connected", "start_datetime": "2026-12-24T04:00:00", "end_datetime": "2026-12-24T04:03:00",
            "duration_in_seconds": 180}
    items = [
        {**done, "attempt_id": "ok", "interaction_id": "20261224/x", "agent_variables": {"meds_taken": "some", "missed_meds": "Aspirin", "summary": "Fine."}},
        {**done, "attempt_id": "running", "end_datetime": None},
        {**done, "attempt_id": "test", "is_debug_call": 1, "agent_variables": {"meds_taken": "all"}},
        {**done, "attempt_id": "mic", "user_identifier": "saathi-mic-test", "agent_variables": {"meds_taken": "all"}},
        {"attempt_id": "again", "connectivity_status": "no_answer", "next_action_status": "retry"},
        {"attempt_id": "missed", "connectivity_status": "no_answer", "next_action_status": "UNKNOWN", "attempted_at": "2026-12-24T15:00:00"},
        {**done, "attempt_id": "voicemail", "ended_by": "VOICEMAIL", "agent_variables": {"meds_taken": "unclear"}},
    ]

    def answer(request):
        path = request.url.path
        if path == "/api/analytics/v1/org/ws/saathi/attempts":
            return httpx.Response(200, json={"items": items})
        if path == "/api/analytics/v1/org/ws/saathi/transcripts/20261224/x":
            return httpx.Response(200, json={"messages": [{"role": "assistant", "content": "Namaste"}, {"role": "user", "content": "Haan"}]})
        return httpx.Response(200, json={"answers": {}})

    late = {"id": "m2", "status": "queued", "text": "Later", "at": "2026-12-24T04:10:00.000Z"}
    client.put("/api/state", json={**REAL, "messages": [*REAL["messages"], late]})
    calling(monkeypatch, answer)
    client.portal.call(main.sync_calls)
    client.portal.call(main.sync_calls)
    state = client.get("/api/state").json()
    calls = {c["id"]: c for c in state["calls"]}
    assert len(state["calls"]) == 3 and set(calls) == {"ok", "missed", "voicemail"}
    assert calls["ok"]["at"] == "2026-12-24T04:00:00.000Z"
    assert calls["ok"]["transcript"] == [{"role": "agent", "text": "Namaste"}, {"role": "parent", "text": "Haan"}]
    assert (calls["ok"]["slot"], calls["ok"]["missed"]) == ("morning", ["Aspirin"])
    assert (calls["missed"]["slot"], calls["missed"]["status"]) == ("night", "no_answer")
    assert calls["voicemail"]["status"] == "voicemail"
    assert [m["status"] for m in state["messages"]] == ["played", "queued"]


def test_start_fresh_does_not_bring_old_calls_back(client, monkeypatch):
    client.put("/api/state?replace=true", json=REAL)
    since = client.get("/api/state").json()["callsSince"]
    client.put("/api/state", json=REAL)
    assert client.get("/api/state").json()["callsSince"] == since
    seen = calling(monkeypatch, lambda r: httpx.Response(200, json={"items": []}))
    client.portal.call(main.sync_calls)
    assert main.to_iso(seen[0].url.params["start_datetime"]) == since


def test_sarvam_webhook_format(client):
    base = {"attempt_id": "w1", "app_id": "saathi", "app_version": 1}
    assert client.post("/hooks/on-end", json={**base, "connectivity_status": "no_answer", "next_action_status": "retry"}).json()["pending"]
    call = client.post("/hooks/on-end", json={
        **base, "status": "connected", "duration": 20, "final_agent_variables": {"meds_taken": "all"},
        "interaction_transcript": [{"role": "user", "en_text": "Yes"}]}).json()["call"]
    assert (call["id"], call["status"], call["medsTaken"]) == ("w1", "completed", "all")
    assert call["transcript"] == [{"role": "parent", "text": "Yes"}]


def test_public_tunnel_reaches_hooks_but_not_the_api(client, monkeypatch):
    assert client.get("/api/state", headers={"host": "x.example"}).status_code == 403
    assert client.get("/api/state", headers={"x-forwarded-for": "1.2.3.4"}).status_code == 403
    assert client.get("/api/state", headers={"host": "localhost:8787"}).status_code == 200
    assert client.post("/hooks/on-start", headers={"host": "x.example"}).status_code == 200
    monkeypatch.setenv("HOOK_SECRET", "s")
    assert client.post("/hooks/on-start").status_code == 401
    assert client.post("/hooks/on-start", headers={"x-hook-secret": "s"}).status_code == 200


def test_bad_input_and_unknown_routes(client):
    assert client.put("/api/state", content="{").status_code == 400
    assert client.put("/api/state", json=[1]).status_code == 400
    assert client.get("/api/nope").status_code == 404


def test_polish_cannot_drop_safety_or_disclosure():
    out = keep_safety({"instruction": "Be nice.", "greeting": "Hi Ma"}, "original", "I am an AI assistant")
    assert all(rule in out["instruction"] for rule in SAFETY_RULES)
    assert out["greeting"] == "I am an AI assistant"


def test_document_parsing(client, monkeypatch):
    async def no_wait(_):
        pass

    monkeypatch.setattr("app.sarvam.asyncio.sleep", no_wait)

    def answer(request):
        path = request.url.path
        if path.endswith("/parse"):
            assert b'filename="rx.png"' in request.read()
            return httpx.Response(200, json={"job_id": "j"})
        if path.endswith("/status"):
            return httpx.Response(200, json={"status": "Completed"})
        if path.endswith("/results"):
            return httpx.Response(200, json={"pages": [{"content": "Aspirin 75 mg"}]})
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps({"medicines": [{"name": "Aspirin"}]})}}]})

    fake_sarvam(monkeypatch, answer)
    out = client.post("/api/documents/parse", json={"fileBase64": "data:image/png;base64,YQ==", "filename": "rx.png", "mime": "image/png"}).json()
    assert out == {"text": "Aspirin 75 mg", "medicines": [{"name": "Aspirin"}]}
