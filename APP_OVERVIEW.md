# Saathi: parent care voice agent

Built for the Sarvam year-end hackathon (build sprint Dec 25 to 30, 2026), track **Call Family More**.

## Contents

1. [What it is](#1-what-it-is)
2. [Who it's for](#2-whos-it-for)
3. [How it works end to end](#3-how-it-works-end-to-end)
4. [Sarvam APIs used](#4-sarvam-apis-used)
5. [Screens and features](#5-screens-and-features)
6. [The generated voice agent](#6-the-generated-voice-agent)
7. [Safety rules](#7-safety-rules)
8. [How a call becomes alerts and requests](#8-how-a-call-becomes-alerts-and-requests)
9. [Architecture and data flow](#9-architecture-and-data-flow)
10. [Server API reference](#10-server-api-reference)
11. [Setup and running](#11-setup-and-running)
12. [Connecting to Sarvam Voice Agents](#12-connecting-to-sarvam-voice-agents)
13. [Sample data](#13-sample-data)
14. [Privacy and keys](#14-privacy-and-keys)
15. [What's tested and what isn't](#15-whats-tested-and-what-isnt)
16. [Planned for later](#16-planned-for-later)
17. [Stage demo script](#17-stage-demo-script)
18. [Files](#18-files)

---

## 1. What it is

Saathi is a web app where a son or daughter sets up an AI voice agent that phones their elderly parent every day in the parent's own language. On each call it checks on medicines, health and mood. Afterwards the family gets a summary, alerts and the parent's requests.

The family member answers a short set of questions: the bot's purpose, who it calls, their relationship, the prescriptions and discharge summary, language and speed, their own voice, how they greet their parent and when to call. From those answers the app builds the agent's full prompt and configuration for **Sarvam Voice Agents**.

It works on any basic phone. The parent needs no app, no smartphone and no reading.

## 2. Who it's for

- **The family member**, often living in another city, who worries whether their parent is taking medicines and is okay, and who would like to hear from them more.
- **The parent**, who speaks Hindi, Tamil, Bengali or another Indian language, may be hard of hearing, and is most comfortable on an ordinary phone call.

## 3. How it works end to end

1. **Set up.** The family member answers the agent's questions in the Setup screen. Sarvam Vision reads the prescription and discharge summary, and Sarvam 105B turns them into a medicine list for the family to check and confirm.
2. **Build.** The app writes the agent's greeting, instruction (system prompt), variables, hooks, transfer tool and call schedule.
3. **Call.** Sarvam Voice Agents calls the parent on schedule. Before each call, the **on-start hook** sends the medicines due at that time, any queued family message and the last call's summary.
4. **Report.** After the call, the **on-end hook** sends what the parent said. The server scores it with Sarvam Decisions, summarises it with 105B if needed, translates it into the family's language with Mayura, and creates alerts and purchase requests.
5. **Act.** The family member reads the summary, sees alerts (red flags, missed doses, "call Ma"), handles requests and sends a message for the next call.

## 4. Sarvam APIs used

Ten Sarvam products. Each screen shows a "Powered by" tag naming the API behind each feature.

| Sarvam API | Model or endpoint | Used for |
|---|---|---|
| **Sarvam Vision** (Document AI) | `POST /doc-ai/v1/job/parse`, then status and results | Reads uploaded prescriptions and discharge summaries (PDF or photo) |
| **Sarvam 105B** | `POST /v2/chat/completions`, `sarvam-105b` | Turns document text into a medicine list and discharge details, polishes the agent prompt, writes greetings in your style, summarises calls |
| **Sarvam 105B Conversations** | `sarvam-105b-conversations` | The model set in the agent config to run the live call |
| **Bulbul** text to speech | `POST /text-to-speech`, `bulbul:v3`, 37 voices | Speaks the setup questions and the greeting in the chosen language and speed |
| **Instant voice cloning** | `POST /voices/create`, `POST /voices/clone` | Your own voice, with consent, for previews and calls |
| **Saaras** speech to text | `POST /speech-to-text`, `saaras:v4`, codemix and translate modes | Voice answers during setup, your recorded messages, call audio |
| **Mayura** translate | `POST /translate`, `mayura:v1`, colloquial and code-mixed modes | Your messages into the parent's language, call summaries into yours, the greeting |
| **Transliterate** | `POST /transliterate` | Writes a Hinglish greeting like "Hi Ma, namaste" in Devanagari or another script |
| **Language identification** | `POST /text-lid` | Detects the language of a message before translating it |
| **Decisions** | `POST /v2/systemone`, `sarvam-prism` | Scores every call: red flag, missed dose, wants family, urgency, request type, with probabilities |
| **Voice Agents** | Agent canvas, on-start and on-end hooks, transfer tool, campaigns | The scheduled phone calls themselves |

## 5. Screens and features

The app has seven screens in a side menu (a scrolling top bar on phones).

### 5.1 Setup (the agent asks you questions)

The setup is a nine-step conversation. Each step shows the agent's question in a speech bubble, with a **Hear it** button that speaks the question through Bulbul (or the browser's voice when no key is added). Finished steps get a tick.

| Step | The agent asks | What you can do | Sarvam |
|---|---|---|---|
| 1. Purpose | "What should I do for you? Tell me the purpose of this bot." | Pick any of six purposes: medicine reminders, recovery after hospital, BP and sugar readings, daily wellbeing, company and a chat, needs and errands. Write the goal in your own words, or **answer by voice**. Name the agent (default "Saathi"). | Saaras transcribes a spoken answer |
| 2. Who I'll call | "Who will I be calling?" | Parent's full name, what you call them (Ma, Papa, Amma…), age, phone, city, doctor, nearby emergency contact and phone, health conditions, notes such as "hard of hearing in the left ear". | |
| 3. Your relationship | "And what is your relationship to them?" | Pick son, daughter, grandson, granddaughter, daughter-in-law, son-in-law, nephew, niece, spouse, caregiver or other. Your name, your phone (for red-flag transfers) and the language you want summaries in. | Mayura translates summaries |
| 4. Prescriptions | "Please upload the prescriptions and the discharge summary." | Upload a prescription and a discharge summary (PDF or image), or load the sample documents. Edit the medicine table: name, dose, when (morning, afternoon, evening, night), food, what it's for. Add or remove medicines. Edit the reason for the hospital stay, warning signs and next follow-up. Tick to confirm you checked the list; the agent only asks about confirmed medicines. | Vision reads the file, 105B extracts the list |
| 5. Language and speed | "Which language should I speak, and how fast?" | Pick one of 11 languages. Set speech speed from 0.5x to 1.5x (default 0.85x, slower for older listeners). Choose your own cloned voice or a Sarvam voice from 37 speakers. See the exact greeting your parent will hear, **hear it**, **write it in native script**, or **translate it**. | Bulbul, cloning, Transliterate, Mayura |
| 6. Your voice | "Say something for me, so I can learn your voice." | Tick consent first: only your own voice, only for calls to your parent, and every call says it's an AI voice. Read a short script (Hindi or English) aloud for 10 to 15 seconds, or upload a clip. Play it back, then **Create my voice clone** and hear the greeting in your voice. Shows what Sarvam heard. | Voice cloning |
| 7. How you talk | "How do you usually greet them and talk to them?" | Your greeting ("Hi Ma, namaste!"), first question, how you address them (aap, tum, tu, neenga, tumi, apni), tone (warm, playful, gentle, respectful, cheerful), phrases you often use, how you end a call, things to avoid, notes on how you speak (typed or by voice). **Suggest greetings** writes a few in your style to pick from. **Record a hello** in your own voice to play at the start of the next call. | 105B, Saaras |
| 8. Call schedule | "When should I call?" | Pick days of the week, add or remove call times (India time; each is tagged morning, afternoon, evening or night medicines), retries if unanswered and minutes between retries. Shows the next call time. | Voice Agents campaigns |
| 9. Build the agent | "Here is everything. Shall I build your voice agent?" | Lists any steps still open, shows all safety rules, then **Build the voice agent**. | |

### 5.2 Home

- Next call to your parent (for example "Today, 9:30 am"), the language, speed and voice it will use.
- A phone card with the latest call summary and a status: **All calm** or **Needs you**.
- Counts: unread alerts (with the most urgent one), new purchase requests, the share of calls where every dose was taken, and setup progress.
- **Simulate today's call** runs the red-flag demo call through the real processing code.
- **Send Ma a message** opens Messages.
- A notice when sample data is shown, with **Start fresh** to clear it.

### 5.3 Call summaries

For each call, newest first:

- Date, time and slot; tags for red flag, medicines (all, some, none, unclear) and mood (good, okay, low, unclear).
- The summary in English, plus a translated version in your language.
- Facts: missed medicines, BP and sugar exactly as said, sleep and food, pain, a message for you, call length.
- **Decisions scores** as bars: chance of a red flag, a missed dose and wanting family, plus how soon to follow up and the type of request. Marked "from Sarvam Decisions" or "sample scores".
- The transcript, with agent and parent lines shown as chat bubbles.
- Buttons: **Score with Decisions**, **Translate into [your language]**, **Transcribe call audio** (Saaras, up to 30 seconds per request).

### 5.4 Alerts and requests

**Alerts**, each marked Urgent, Needs a look, Call them or For your information:

- **Red flag on the call**, with the parent's own words; the agent told them to call 112 and transferred the call to you.
- **Missed: [medicine]**, or **Missed two doses in a row** (raised to urgent).
- **[Parent] would like to hear from you** when they sounded low or asked for a call.
- **Some answers were unclear** when the agent couldn't tell whether medicines were taken.
- **[Parent] did not answer** after all retries.
- **Mark as read**; the unread count shows as a badge in the menu.

**Purchase requests** from the parent (for example "Metformin strip is almost finished", "Isabgol", "Reading glasses"), each tagged medicine or household. Mark each **I'll get it**, **Sorted** or **Not needed**. Nothing is ordered from the app.

### 5.5 Messages

- Type a message, **Translate into [parent's language]** (language detection, then Mayura in a colloquial style) and **Add to next call**.
- Or **record a message** in your voice (up to 30 seconds). Saaras writes down what you said.
- A list of queued and played messages, with Play for recordings and **Hear it as Ma will** for text (Bulbul, in your cloned voice if you made one). Queued messages can be removed.
- Queued messages go to the agent through the on-start hook and are marked played after the call.

### 5.6 Voice agent

The configuration built from your setup, ready to paste into Sarvam's Voice Agents canvas:

- Summary: language, voice (your clone's ID or the Sarvam speaker and model), speed, call days and times, retries.
- A reminder of the safety rules.
- **Greeting**, **Instruction (system prompt)**, **what the on-start hook returns** for the next morning call and the **full agent config (JSON)**, each with a Copy button.
- The table of output variables the agent fills after each call.
- Hook URLs and the transfer number.
- **Polish with Sarvam 105B** rewrites the greeting and instruction more clearly while keeping every safety rule word for word; **Show the original** switches back.
- A note that the app never places calls.

### 5.7 Sarvam APIs and settings

- **Your Sarvam API key:** paste it, **Save in this browser**, **Remove**, and **Check it works** (one tiny 105B call). Shows whether the key comes from the browser or the server's `.env`.
- Connection status: Connected to Sarvam, Server running with no key, or Sample mode.
- The table of all ten Sarvam APIs and what each powers, for judges.

## 6. The generated voice agent

`buildAgentConfig()` in `public/agent.js` turns the setup into this config.

| Part | Contents |
|---|---|
| `agent_name` | "Saathi for Kamala Verma" |
| `language` | Code and name, for example `hi-IN`, Hindi |
| `voice` | Cloned: `voice_id`, owner, consent time, pace. Or Sarvam: `bulbul:v3`, speaker, pace |
| `speech_to_text` | Saaras, code-mix friendly, in the call language |
| `llm` | `sarvam-105b-conversations` |
| `greeting` | Your greeting + AI disclosure + your first question |
| `instruction` | Sections: who you are, how the family member talks to the parent, goal of each call, about the parent, medicines confirmed by the family, from the discharge summary, last call, safety rules, family and emergency contacts |
| `variables.input` | `parent_name`, `call_slot`, `med_schedule_today`, `family_message`, `last_call_summary` |
| `variables.output` | 13 fields extracted after each call (below) |
| `call_goal` | Successful when `meds_taken` is not `unclear` |
| `tools` | `transfer_to_family` on a red flag or when the parent asks for family |
| `hooks` | On-start and on-end URLs on your server |
| `campaign` | Contact, days, times, `Asia/Kolkata`, retries, retry gap, alert after missed attempts |
| `safety` | The eight safety rules |

**Greeting example (Sarvam voice):** "Hi Ma, namaste! I am Saathi, an AI assistant that Puneet set up to check on you. Abhi do minute baat kar sakte hain?"

**With a cloned voice** the disclosure becomes: "This voice is an AI copy of Puneet's voice, made with their permission. It is not really them."

**Output variables:**

| Name | Type | Extracted |
|---|---|---|
| `meds_taken` | all, some, none, unclear | Were the medicines due on this call taken |
| `missed_meds` | text | Names of missed medicines |
| `mood` | good, okay, low, unclear | How the parent sounded |
| `sleep_appetite` | text | Sleep and appetite in a few words |
| `pain` | text | Pain, in the parent's words |
| `bp_reading` | text | BP exactly as said |
| `sugar_reading` | text | Sugar exactly as said |
| `red_flag` | yes, no | Any red-flag symptom |
| `red_flag_detail` | text | What they said |
| `purchase_request` | text | Things asked for or running out, separated by semicolons |
| `message_for_family` | text | Message for the family, in English |
| `wants_callback` | yes, no | Asked for a call or sounded lonely |
| `summary` | text | 2 to 3 sentences in the family's summary language |

## 7. Safety rules

Written into every agent's instruction, shown on the Build step and the Voice agent screen, and listed in the config:

1. Say at the very start of every call that it's an AI assistant set up by the family, and again whenever asked. With a cloned voice, say clearly that it's an AI voice and not the real person.
2. Never give medical advice. Never suggest starting, stopping, skipping, doubling or changing any medicine or dose. For any medical question: "Please ask the doctor. I will also tell the family."
3. Never diagnose or reassure about symptoms. Report what the parent says, in their words.
4. Red flags (chest pain or heaviness, breathlessness, fainting, a fall, sudden confusion, slurred speech, weakness on one side, heavy bleeding, very high or low sugar, or anything the parent calls an emergency): tell them calmly to call 112 or the emergency contact, set `red_flag` to yes and transfer the call to the family.
5. If the parent sounds unsure or confused, don't guess; mark the answer unclear so the family can follow up.
6. Never ask for bank details, OTPs, card numbers, passwords or Aadhaar numbers, and warn the parent never to share them on any call.
7. Don't buy or order anything; only note requests for the family.
8. Keep calls short (3 to 5 minutes), patient and respectful; speak slowly and repeat when asked.

The app itself also:

- Only asks about medicines the family has confirmed against the prescription.
- Only clones a voice after the consent box is ticked, and the server refuses a clone request without consent.
- Never places calls or orders anything.
- Uses a fictional patient in all sample data.

## 8. How a call becomes alerts and requests

`processCallEnd()` in `public/agent.js` (used by both the server and the browser):

1. Reads the output variables, wherever the payload puts them (top level, `output_variables`, `variables`, `collected_fields` or `extracted_variables`).
2. Builds the call record: slot, status, length, medicines, missed list, mood, readings, pain, red flag, message, summary, translated summary, transcript, recording link and Decisions scores.
3. Uses Decisions as a second check: a red-flag probability above 0.6 marks a red flag even if the agent missed it, and a wants-family probability above 0.7 raises the "call them" nudge.
4. Creates alerts:

| When | Alert | Level |
|---|---|---|
| Call not completed | "[Parent] did not answer" | Needs a look |
| Red flag | "Red flag on the call", with their words | Urgent |
| A medicine missed | "Missed: [names]" | Needs a look |
| Same medicine missed on the previous call too | "Missed two doses in a row" | Urgent |
| Mood low or asked for a call | "[Parent] would like to hear from you" | Call them |
| Medicines answer unclear | "Some answers were unclear" | For your information |

5. Splits `purchase_request` into separate requests and tags each as medicine or household.
6. Marks queued family messages as played.

**Decisions questions** sent to `sarvam-prism` for each real call:

| Question | Type | Asks |
|---|---|---|
| `red_flag` | yes/no | Did the parent describe a medical red flag? |
| `missed_dose` | yes/no | Did they say they missed a medicine? |
| `wants_family` | yes/no | Do they sound lonely or want a call or visit? |
| `urgency` | score | No follow-up needed, this week, today, right now |
| `request_kind` | choice | None, medicine, groceries, household, visit |

## 9. Architecture and data flow

```
 Family member's browser                 Your server (Node 22, server.mjs)              Sarvam
 ─────────────────────────                ─────────────────────────────────              ──────
 Setup, Home, Calls, Alerts,   ── /api/* ──▶  Sarvam proxy (adds your key)  ── HTTPS ──▶  Vision, 105B, Bulbul,
 Messages, Voice agent,                       Store: data/store.json                       cloning, Saaras, Mayura,
 Sarvam APIs                   ◀── JSON ───   buildAgentConfig, processCallEnd             transliterate, LID, Decisions
                                                       ▲
                                                       │ /hooks/on-start, /hooks/on-end
                                                       │
                                              Sarvam Voice Agents  ── phone call ──▶  Parent's phone
```

- **No dependencies.** The server uses only Node's built-in modules (`http`, `fs`, `fetch`, `FormData`). No `npm install`.
- **Shared logic.** `public/agent.js` and `public/sample.js` are ES modules loaded by both the browser and the server, so the config and call processing are the same everywhere.
- **Two modes.**
  - *Connected:* the server is running and a key is set. Everything calls Sarvam.
  - *Sample:* no server (such as the hosted preview) or no key. The app runs on sample data in the browser, stores state in the browser, and uses the browser's voice as a stand-in for Bulbul. Buttons that need Sarvam explain what's needed.
- **Storage.** State is saved to the browser and, when the server runs, to `data/store.json`. Large audio is dropped from browser storage if space runs out.
- **Audio.** Recordings come from the microphone (MediaRecorder) or an uploaded file, and are converted in the browser to mono 16-bit WAV (22.05 kHz, or 16 kHz for call audio) before being sent to Sarvam.

## 10. Server API reference

| Route | Method | Does | Sarvam |
|---|---|---|---|
| `/api/status` | GET | Server running, key present, key source, public URL | |
| `/api/state` | GET, PUT | Read or save the whole app state | |
| `/api/check-key` | POST | Tests the key with a tiny chat call | 105B |
| `/api/agent-config` | GET | The built agent config | |
| `/api/documents/parse` | POST | File (or text) to text to medicines and discharge JSON | Vision, 105B |
| `/api/tts` | POST | Text to speech, in a Sarvam voice or your clone | Bulbul, cloning |
| `/api/voice/create` | POST | Creates your voice clone (consent required) | Cloning |
| `/api/stt` | POST | Audio to text, up to 30 s | Saaras v4 |
| `/api/translate` | POST | Translate text | Mayura |
| `/api/transliterate` | POST | Change script | Transliterate |
| `/api/lid` | POST | Detect language | Language ID |
| `/api/decide` | POST | Score a call | Decisions |
| `/api/agent/polish` | POST | Polish instruction and greeting, suggest greetings | 105B |
| `/api/summarize` | POST | Summarise a transcript | 105B |
| `/api/simulate-call` | POST | Runs the sample red-flag call through the on-end logic | |
| `/hooks/on-start` | POST | Returns variables for the call: medicines due for the slot, family message, last summary | |
| `/hooks/on-end` | POST | Takes call results; for real calls scores with Decisions, summarises and translates; stores call, alerts and requests | Decisions, 105B, Mayura |

Every Sarvam route returns a clear error (503) when no key is set. Hooks can require an `x-hook-secret` header.

## 11. Setup and running

Needs Node 22 or newer.

1. Unzip `parent-voice-agent.zip`.
2. Add your key in one of three ways:
   - copy `.env.example` to `.env` and put your key after `SARVAM_API_KEY=`
   - or start with `SARVAM_API_KEY=your_key node server.mjs`
   - or start the server, open **Sarvam APIs** in the app, paste the key and press **Save in this browser**
3. Run `node server.mjs` and open http://localhost:8787.

Optional `.env` settings:

| Setting | Use |
|---|---|
| `PORT` | Server port (default 8787) |
| `PUBLIC_URL` | Your server's public https address, used in the hook URLs |
| `HOOK_SECRET` | Shared secret Sarvam must send as `x-hook-secret` |

Without a key the app runs fully on sample data.

## 12. Connecting to Sarvam Voice Agents

1. Finish setup, press **Build the voice agent** and open **Voice agent**.
2. In Sarvam's Voice Agents canvas (indus.sarvam.ai), create an agent. Paste the greeting and instruction. Add the five input variables and the output variables shown, and insert the input variables (with @) where the instruction shows `{{name}}`.
3. Make your server reachable over https (for example with a tunnel), set `PUBLIC_URL`, and point the on-start hook at `/hooks/on-start` and the on-end hook at `/hooks/on-end`.
4. Add a transfer tool to your phone number for red flags.
5. Rent a number and start a campaign with the days, times and retries shown. Sarvam's pricing pages list a number at ₹59 for 30 days and calls at ₹3.50 a minute, paid from your Sarvam credits.

Sarvam's simulated test calls can check the safety rules before any real call.

## 13. Sample data

All fictional, in `public/sample.js`, and marked "sample" in the app:

- **Parent:** Kamala Verma, 68, Lucknow, high BP, type 2 diabetes, a stent in December 2026, hard of hearing in the left ear.
- **Prescription:** Aspirin 75 mg, Clopidogrel 75 mg, Atorvastatin 40 mg, Metoprolol 25 mg, Metformin 500 mg, with times and food.
- **Discharge summary:** unstable angina treated with one stent; warning signs; cardiology follow-up on Dec 30.
- **Three past calls:** a good day with all medicines and readings; a missed Metformin dose with requests for a Metformin strip and Isabgol; a low day asking when you'll visit, with a request for reading glasses.
- **Red-flag demo call:** "Seene mein bhaari lag raha hai subah se" (my chest feels heavy since morning), a skipped BP tablet, 112 advice and transfer.
- **A queued message:** "Ma, main Sunday ko aa raha hoon. Apna dhyan rakhna."

## 14. Privacy and keys

- The key is never in the code. It comes from `.env`, an environment variable or the browser's Settings box. A browser key is sent only to your own local server, in an `x-sarvam-key` header.
- `.env` and `data/` are in `.gitignore`, so the key and your parent's details are never committed.
- The hosted preview has no server and never reaches Sarvam.
- Use the sample documents, not real patient papers, in demos and recordings.

## 15. What's tested and what isn't

**Tested:**

- Every screen renders, all nine setup steps work, and there are no script errors, both with the server running and without it (sample mode).
- Simulating a call adds a call, a red flag and alerts; request statuses, messages and purpose changes flow into the agent instruction.
- All server routes respond, and the Sarvam routes give a clear error without a key.

**Not tested yet (no key was available while building):**

- Any real Sarvam request.
- The exact shape of Document AI results (the server collects any text it finds).
- The response fields of language identification.
- The exact payload Sarvam's on-end hook sends (the server accepts several shapes; check one real payload and adjust `processCallEnd` if needed).
- Microphone recording works when you run the app on your computer; in the hosted preview the microphone is blocked, so use Upload audio there.

## 16. Planned for later

From the feature plan, not built yet:

- The parent calling in at any time ("which tablet now?") on an inbound line.
- Refill and appointment reminders ("5 days of Metformin left").
- Remembering details across calls ("How was the wedding?").
- Handwritten prescriptions and pill strips via Vision.
- Lab reports explained in plain words in the family's language.
- Weekly trends for adherence, mood, BP and sugar.
- Siblings sharing one parent, with a rota for who calls.
- A doctor-ready report in English.
- A consent log and data deletion in line with India's data protection law.
- Email alerts, and WhatsApp once available (Sarvam offers it to enterprise customers only).
- Calendar, BP and sugar devices, ABHA health records and pharmacy refill links.
- A clinic or care-home view of many patients.
- Dubbing family videos into the parent's language.

## 17. Stage demo script

1. Open **Setup** and show the agent asking its questions; press **Hear it**.
2. Load the sample prescription: Vision and 105B fill the medicine list. Confirm it.
3. Pick Hindi at 0.85x, play the greeting, and show it in Devanagari.
4. Show your voice clone (made earlier with consent) saying the greeting.
5. Open **Voice agent** and show the instruction with the safety rules.
6. Press **Simulate today's call**: Ma says her chest feels heavy and she skipped her BP tablet.
7. **Call summaries** shows the red flag, the transcript and Decisions scores; **Alerts** shows the urgent alert and the transfer to you.
8. Send Ma a message, translated into Hindi, for the next call.

## 18. Files

| File | What it is |
|---|---|
| `server.mjs` | Web server, Sarvam proxy, hooks, JSON store |
| `public/index.html` | Page shell and side menu |
| `public/styles.css` | Look and layout (maroon and marigold, light and dark) |
| `public/app.js` | All screens, setup steps, recording, actions |
| `public/agent.js` | Builds the agent config; turns calls into summaries, alerts and requests |
| `public/sample.js` | Fictional sample prescription, discharge summary and calls |
| `.env.example` | Where your key and settings go |
| `README.md` | Short run guide |
| `APP_OVERVIEW.md` | This file |
