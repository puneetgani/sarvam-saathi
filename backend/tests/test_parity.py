"""The browser has its own copy of agent.py for previews. Check they agree."""
import json
import shutil
import subprocess
from pathlib import Path

import pytest

from app import agent

LIB = Path(__file__).resolve().parents[2] / "frontend" / "src" / "lib"
SCRIPT = """
import * as a from '%(lib)s/agent.js'; import * as s from '%(lib)s/sample.js';
const base = { ...s.sampleSetup(), medicines: s.SAMPLE_MEDICINES, medsConfirmed: true, discharge: s.SAMPLE_DISCHARGE,
  language: { code: 'hi-IN', pace: 0.85, speaker: 'ritu' }, schedule: { days: [0, 6], times: ['09:30'], retries: 0 },
  messages: [{ id: 'm', status: 'queued', text: 'Hello Ma' }], calls: [{ status: 'completed', missed: ['Metoprolol'], summary: 'Fine.' }] };
const states = [{}, base, { ...base, medsConfirmed: false }, { ...base, style: { ...base.style, phrases: 'one\\n two \\n' } },
  { ...base, medicines: s.SAMPLE_MEDICINES.slice(0, 1), language: { code: 'ta-IN', pace: 1, voiceMode: 'clone' }, voiceClone: { voiceId: 'v1' }, me: { summaryLanguage: 'ta-IN' } }];
const at = '2026-12-24T04:00:00.000Z';
const payloads = [...s.SAMPLE_CALL_PAYLOADS, s.SAMPLE_RED_FLAG_PAYLOAD, { status: 'no_answer', call_slot: 'night' }, { variables: { meds_taken: 'all' } },
  { collected_fields: { meds_taken: 'all', pain: 'tight chest' }, decisions: { redFlag: 0.9, wantsFamily: 0.9 } }].map((p, i) => ({ ...p, call_id: 'c' + i, ended_at: at }));
console.log(JSON.stringify({ states, payloads, languages: a.LANGUAGES, purposes: a.PURPOSES, safety: a.SAFETY_RULES, redFlag: s.SAMPLE_RED_FLAG_PAYLOAD,
  configs: states.map((x) => a.buildAgentConfig(x, { baseUrl: 'https://x' })),
  starts: states.map((x) => ['morning', 'evening', ''].map((slot) => a.onStartVariables(x, slot))),
  ends: states.map((x) => payloads.map((p) => a.processCallEnd(p, x))) }));
"""


def without_ids(out):
    for row in out["alerts"] + out["requests"]:
        row.pop("id")
    return out


@pytest.mark.skipif(not shutil.which("node"), reason="needs node")
def test_python_and_browser_logic_agree():
    run = subprocess.run(["node", "--input-type=module", "-e", SCRIPT % {"lib": LIB.as_uri()}],
                         capture_output=True, text=True, check=True)
    js = json.loads(run.stdout)
    assert {x["code"]: x["name"] for x in js["languages"]} == agent.LANGUAGES
    assert js["purposes"] == agent.PURPOSES
    assert js["safety"] == agent.SAFETY_RULES
    assert js["redFlag"] == agent.SAMPLE_RED_FLAG_PAYLOAD
    for i, state in enumerate(js["states"]):
        assert agent.build_agent_config(state, "https://x") == js["configs"][i]
        assert [agent.on_start_variables(state, x) for x in ("morning", "evening", "")] == js["starts"][i]
        for payload, expected in zip(js["payloads"], js["ends"][i]):
            assert without_ids(agent.process_call_end(payload, state)) == without_ids(expected)
