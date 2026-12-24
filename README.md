# Saathi: stay close to family, however far

**Saathi handles the check-up, so your call can be a conversation.**

When you live far from your parents, your calls home can turn into a checklist: medicines, BP, did you eat. Saathi is an AI voice agent that phones your parent in their language and takes care of that part. It passes on your messages, tells you how they are doing, and lets you know when they would like to hear from you. It doesn't replace your call. It gives you a reason to make it, and something to talk about when you do.

Built for the Sarvam hackathon.

## Run it with your Sarvam key

Python (FastAPI) backend, React (Vite) frontend. Needs Python 3.9+ and Node 22+.

First time:

```
python3 -m venv backend/.venv
backend/.venv/bin/pip install -r backend/requirements.txt
cd frontend && npm install && npm run build
```

Then, from the project folder:

```
cd backend && .venv/bin/uvicorn app.main:app --port 8787
```

Open http://localhost:8787. To work on the frontend, keep the backend running, run `npm run dev` in `frontend/` and open the address it prints.

**Your key:** copy `.env.example` to `.env`, put your key after `SARVAM_API_KEY=` and restart the backend. Or open **Sarvam APIs** in the app and paste it there; it then stays in your browser. Real calls report through the hooks, which can only use the `.env` key. `.env` and `data/` are in `.gitignore`.

**Public address:** only `/hooks/*` answers through a tunnel. `/api/*` holds health details, so it only answers on this computer unless you set `ALLOW_REMOTE_API=1`. Set `HOOK_SECRET` before you open a tunnel.

**Tests:** `pip install -r backend/requirements-dev.txt` in the venv, then `cd backend && .venv/bin/python -m pytest`.

Without a key the app runs on sample data for a fictional patient, so you can demo every screen.

## Screens

- **Setup:** nine questions the agent asks you: purpose and goal, who it calls, your relationship, prescriptions and discharge summary (upload or sample), language and speech speed, your voice (consent, record, clone), how you talk to your parent (greeting, phrases, tone, a recorded hello), call schedule, then build.
- **Home:** next call, latest summary, alerts, requests, how often every dose was taken.
- **News from home:** per check-in call: medicines, mood, readings as said, pain, message for you, Decisions scores, transcript.
- **Alerts and requests:** red flags, missed doses, nudges to call, purchase requests you mark as handled. Nothing is ordered from the app.
- **Messages:** type (translated into the parent's language) or record a message; it plays at the start of the next call.
- **Voice agent:** the generated greeting, instruction, output variables, hooks and full JSON, with Copy buttons.
- **Sarvam APIs:** your key, and which Sarvam API powers which feature.

## Sarvam APIs used

| API | Where |
|---|---|
| Sarvam Vision (Document AI parse) | Reads prescriptions and discharge summaries |
| Sarvam 105B | Medicine list from documents, prompt polish, greetings in your style, call summaries; 105B Conversations runs the call |
| Bulbul v3 TTS | Greeting and setup questions, in the chosen language and pace |
| Instant voice cloning | `/voices/create` and `/voices/clone`, your own voice only, with consent |
| Saaras v4 STT | Voice answers in setup, your voice messages, call audio |
| Mayura translate | Messages into the parent's language, summaries into yours |
| Transliterate | Hinglish greeting in native script |
| Language identification | Detects a message's language before translating |
| Decisions (sarvam-prism) | Scores each call: red flag, missed dose, wants family, urgency, request type |
| Voice Agents | The phone calls, on-start and on-end hooks, transfer to family, campaigns |

## Connect it to Sarvam Voice Agents

Real calls are placed by Sarvam, from the agent you create in [Samvaad](https://indus.sarvam.ai/samvaad/home).

1. Build the agent in the app and open **Voice agent**.
2. In Samvaad, create an agent and paste the greeting and instruction. Add the input variables (`parent_name`, `call_slot`, `med_schedule_today`, `family_message`, `last_call_summary`) and the output variables listed on the page, and insert the input variables where the instruction shows `{{name}}`. Add a transfer tool to your phone number for red flags. Commit a version.
3. Under Deploy, Phone Numbers, rent a number or connect your own. Rented numbers and calls use Sarvam credits.
4. Fill in the `SARVAM_*` call settings listed in `.env.example` in your `.env`, then restart the backend.

**Try it first:** `cd backend && .venv-talk/bin/python talk_to_agent.py` lets you talk to the agent through your microphone, without a phone number. Setup is at the top of that file.

**Call now:** the "Ask Saathi to call" button on Home and News from home asks Sarvam to ring the parent straight away, with the medicines due, your queued messages and the last summary. The call opens in the language picked in Setup; speed and voice are set in Samvaad. **Scheduled calls:** start a campaign for the agent in Samvaad; the app does not start scheduled calls itself.

**Results:** the server asks Sarvam for finished calls every minute while it runs, looking back up to three days, so both kinds of call show up without a public address.

**Hooks (optional):** a campaign needs the on-start hook to get the medicines due and your latest message. Expose this server over https (for example with a tunnel), set `PUBLIC_URL` and `HOOK_SECRET` in `.env`, and point the hook at `/hooks/on-start` with the secret in an `x-hook-secret` header. Leave out the on-end hook: results are already read from Sarvam, and a custom payload without Sarvam's `attempt_id` would record the call twice.

## Safety built into every call

AI disclosure at the start of every call (and an explicit "AI voice, not the real person" line with a cloned voice), no medical advice or dose changes, red flags send the parent to 112 and transfer the call to the family, unclear answers go to the family, never ask for OTPs or bank details, never order anything.

## Files

- `backend/app/main.py`: routes, hooks, access rules
- `backend/app/agent.py`: builds the agent config and turns finished calls into summaries, alerts and requests
- `backend/app/sarvam.py`: Sarvam model API calls
- `backend/app/samvaad.py`: places real calls through Sarvam Voice Agents and reads their results
- `backend/app/store.py`: saves to `data/store.json`
- `frontend/src/views/`: one file per screen
- `frontend/src/store.jsx`: app state, saving, sample mode
- `frontend/src/lib/agent.js`: browser copy of `agent.py` for previews and sample mode; a test checks they agree
- `server.mjs`: the earlier Node server, no longer needed; it does not run without the deleted `public/` folder
