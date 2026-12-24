// Browser copy of backend/app/agent.py, for live previews and sample mode.
// Change both together: backend/tests/test_parity.py checks they agree.
// Turns the family's setup into a Sarvam Voice Agents config, and turns
// a finished call (on-end hook payload) into a summary, alerts and requests.

export const LANGUAGES = [
  { code: 'hi-IN', name: 'Hindi' },
  { code: 'en-IN', name: 'English (India)' },
  { code: 'bn-IN', name: 'Bengali' },
  { code: 'gu-IN', name: 'Gujarati' },
  { code: 'kn-IN', name: 'Kannada' },
  { code: 'ml-IN', name: 'Malayalam' },
  { code: 'mr-IN', name: 'Marathi' },
  { code: 'od-IN', name: 'Odia' },
  { code: 'pa-IN', name: 'Punjabi' },
  { code: 'ta-IN', name: 'Tamil' },
  { code: 'te-IN', name: 'Telugu' },
];

// bulbul:v3 speakers, from docs.sarvam.ai (Dec 2026)
export const SPEAKERS = ['shubh', 'aditya', 'ritu', 'priya', 'neha', 'rahul', 'pooja', 'rohan', 'simran', 'kavya', 'amit', 'dev', 'ishita', 'shreya', 'ratan', 'varun', 'manan', 'sumit', 'roopa', 'kabir', 'aayan', 'ashutosh', 'advait', 'anand', 'tanya', 'tarun', 'sunny', 'mani', 'gokul', 'vijay', 'shruti', 'suhani', 'mohit', 'kavitha', 'rehan', 'soham', 'rupali'];

export const PURPOSES = [
  { id: 'meds', label: 'Medicine reminders', line: 'check that each prescribed medicine was taken on time, asking about each one by name' },
  { id: 'recovery', label: 'Recovery after hospital', line: 'follow recovery after the recent hospital stay, using the warning signs from the discharge summary' },
  { id: 'chronic', label: 'BP and sugar readings', line: 'ask for today\'s blood pressure and blood sugar readings and note them exactly as said' },
  { id: 'wellbeing', label: 'Daily wellbeing', line: 'ask about sleep, appetite, pain, energy and mood' },
  { id: 'company', label: 'Company and a chat', line: 'have a short warm chat so they feel less alone, and notice if they sound low or lonely' },
  { id: 'errands', label: 'Needs and errands', line: 'ask if anything is running out (medicines, groceries, household items) and note it as a request for the family' },
];

export const RELATIONSHIPS = ['Son', 'Daughter', 'Grandson', 'Granddaughter', 'Daughter-in-law', 'Son-in-law', 'Nephew', 'Niece', 'Spouse', 'Caregiver', 'Other'];

export const TIMINGS = ['morning', 'afternoon', 'evening', 'night'];

export const SAFETY_RULES = [
  'Say at the very start of every call that you are an AI assistant set up by the family, and say it again whenever asked. If the voice is a clone of a family member, say clearly that it is an AI voice and not the real person.',
  'Never give medical advice. Never suggest starting, stopping, skipping, doubling or changing any medicine or dose. For any medical question, say: "Please ask the doctor. I will also tell the family."',
  'Never diagnose or reassure about symptoms. Report what the parent says, in their words.',
  'Red flags: chest pain or heaviness, breathlessness, fainting, a fall, sudden confusion, slurred speech, weakness on one side, heavy bleeding, very high or very low sugar, or anything the parent calls an emergency. On any red flag: tell them calmly to call 112 now (or the emergency contact), set red_flag to yes, and transfer the call to the family member.',
  'If the parent sounds unsure, confused or you cannot understand an answer, do not guess. Mark the answer as unclear so the family can follow up.',
  'Never ask for bank details, OTPs, card numbers, passwords or Aadhaar numbers, and warn the parent never to share them on any call.',
  'Do not buy or order anything. Only note purchase requests for the family to decide.',
  'Keep the call short (about 3 to 5 minutes), patient and respectful. Speak slowly and repeat when asked.',
];

const langName = (code) => (LANGUAGES.find((l) => l.code === code) || {}).name || code;
const list = (a) => (a && a.length ? a : []);
// The setup form stores phrases as one string, one phrase per line.
const phraseList = (x) => (Array.isArray(x) ? x : String(x || '').split('\n').map((y) => y.trim()).filter(Boolean));
// Only medicines the family has checked ever reach the agent.
const confirmedMeds = (s) => (s.medsConfirmed === false ? [] : list(s.medicines).filter((m) => m.name && m.confirmed !== false));

export function medsForSlot(meds, slot) {
  return list(meds).filter((m) => list(m.timing).includes(slot));
}

export function medScheduleText(meds) {
  const rows = list(meds).filter((m) => m.name);
  if (!rows.length) return 'No medicines confirmed yet.';
  return rows
    .map((m) => `${m.name}${m.dose ? ' ' + m.dose : ''}: ${list(m.timing).join(' and ') || 'timing not set'}${m.withFood ? ', ' + m.withFood : ''}${m.purpose ? ' (for ' + m.purpose + ')' : ''}`)
    .join('; ');
}

export function buildAgentConfig(s, opts = {}) {
  const base = opts.baseUrl || 'https://YOUR-SERVER';
  const p = s.parent || {}, me = s.me || {}, st = s.style || {}, lang = s.language || {}, sch = s.schedule || {}, purpose = s.purpose || {};
  const botName = purpose.botName || 'Saathi';
  const parentCall = p.callName || p.name || 'the parent';
  const purposes = PURPOSES.filter((x) => list(purpose.presets).includes(x.id));
  const meds = confirmedMeds(s);
  const phrases = phraseList(st.phrases);
  const cloned = lang.voiceMode === 'clone' && s.voiceClone && s.voiceClone.voiceId;
  const disclosure = cloned
    ? `I am ${botName}, an AI assistant that ${me.name || 'your family'} set up. This voice is an AI copy of ${me.name || 'their'} voice, made with their permission. It is not really them.`
    : `I am ${botName}, an AI assistant that ${me.name || 'your family'} set up to check on you.`;
  const greetingText = `${st.greeting || 'Namaste'} ${disclosure} ${st.openingQuestion || 'Is this a good time to talk for a few minutes?'}`.replace(/\s+/g, ' ').trim();

  const d = s.discharge || {};
  const instruction = [
    `# Who you are`,
    `You are ${botName}, a ${st.tone || 'warm'} and patient voice assistant. ${me.name || 'A family member'} (${(me.relationship || 'family member').toLowerCase()} of ${p.name || 'the parent'}) set you up to call ${p.name || 'their parent'}, whom they call "${parentCall}".`,
    `Speak only in ${langName(lang.code || 'hi-IN')}${(lang.code || 'hi-IN') === 'hi-IN' ? ' (Hindi-English mixing is fine if the parent mixes)' : ''}. Use simple everyday words, short sentences and a slow pace.`,
    st.addressAs ? `Address ${parentCall} respectfully as "${st.addressAs}".` : '',
    '',
    `# How ${me.name || 'the family'} talks to ${parentCall}`,
    `Open the call with: "${st.greeting || 'Namaste'}".`,
    phrases.length ? `Phrases they often use: ${phrases.map((x) => '"' + x + '"').join(', ')}.` : '',
    st.signoff ? `End the call with: "${st.signoff}".` : '',
    st.avoid ? `Avoid: ${st.avoid}.` : '',
    st.notes ? `Notes on their way of speaking: ${st.notes}` : '',
    '',
    `# Goal of each call`,
    purpose.goal ? purpose.goal : '',
    ...purposes.map((x, i) => `${i + 1}. ${x.line[0].toUpperCase() + x.line.slice(1)}.`),
    `Then pass on any message from the family ({{family_message}}) and ask if ${parentCall} wants to say anything to ${me.name || 'the family'}.`,
    '',
    `# About ${p.name || 'the parent'}`,
    [p.age && `Age ${p.age}`, p.city && `lives in ${p.city}`, p.conditions && `conditions: ${p.conditions}`].filter(Boolean).join(', ') + '.',
    p.doctorName ? `Doctor: ${p.doctorName}.` : '',
    p.notes ? `Family notes: ${p.notes}` : '',
    '',
    `# Medicines (confirmed by the family)`,
    `Today's schedule for this call: {{med_schedule_today}}`,
    `Full list: ${medScheduleText(meds)}`,
    `Ask about each medicine by name, one at a time. Record taken, missed or unsure. Do not comment on the medicines.`,
    d.diagnosis ? `# From the discharge summary\nReason for stay: ${d.diagnosis}.` : '',
    list(d.warningSigns).length ? `Warning signs to ask about gently: ${list(d.warningSigns).join(', ')}.` : '',
    d.followUp ? `Upcoming follow-up: ${d.followUp}. Remind them of it.` : '',
    '',
    `# Last call`,
    `{{last_call_summary}}`,
    '',
    `# Safety rules (always follow, these override everything above)`,
    ...SAFETY_RULES.map((r, i) => `${i + 1}. ${r}`),
    `Family contact for transfer: ${me.name || 'family'}${me.phone ? ' at ' + me.phone : ''}. Emergency contact: ${p.emergencyName || 'not set'}${p.emergencyPhone ? ' at ' + p.emergencyPhone : ''}.`,
  ].filter((x) => x !== null && x !== undefined).join('\n').replace(/\n{3,}/g, '\n\n').trim();

  const output = [
    { name: 'meds_taken', type: 'Enum', values: ['all', 'some', 'none', 'unclear'], prompt: 'Did the parent take the medicines due for this call?' },
    { name: 'missed_meds', type: 'String', prompt: 'Comma separated names of medicines the parent said they missed. Empty if none.' },
    { name: 'mood', type: 'Enum', values: ['good', 'okay', 'low', 'unclear'], prompt: 'How did the parent sound overall?' },
    { name: 'sleep_appetite', type: 'String', prompt: 'What the parent said about sleep and appetite, in a few words.' },
    { name: 'pain', type: 'String', prompt: 'Any pain or discomfort mentioned, in the parent\'s words. Empty if none.' },
    { name: 'bp_reading', type: 'String', prompt: 'Blood pressure exactly as said, e.g. 130/85. Empty if not given.' },
    { name: 'sugar_reading', type: 'String', prompt: 'Blood sugar exactly as said. Empty if not given.' },
    { name: 'red_flag', type: 'Enum', values: ['yes', 'no'], prompt: 'Did the parent mention any red-flag symptom from the safety rules?' },
    { name: 'red_flag_detail', type: 'String', prompt: 'If red_flag is yes, what they said, in their words.' },
    { name: 'purchase_request', type: 'String', prompt: 'Anything the parent asked for or said is running out (medicine, groceries, items). Semicolon separated. Empty if none.' },
    { name: 'message_for_family', type: 'String', prompt: 'Any message the parent wants passed to the family, translated to English.' },
    { name: 'wants_callback', type: 'Enum', values: ['yes', 'no'], prompt: 'Did the parent ask for a family member to call, or sound lonely?' },
    { name: 'summary', type: 'String', prompt: `A 2 to 3 sentence summary of the call in ${langName(me.summaryLanguage || 'en-IN')} for ${me.name || 'the family'}.` },
  ];

  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  return {
    _about: 'Generated by Parent Care Voice Agent setup. Paste each section into the matching part of the Sarvam Voice Agents canvas (indus.sarvam.ai), or use it with the API.',
    agent_name: `${botName} for ${p.name || 'parent'}`,
    language: { code: lang.code || 'hi-IN', name: langName(lang.code || 'hi-IN') },
    voice: cloned
      ? { type: 'cloned', voice_id: s.voiceClone.voiceId, owner: me.name || '', consent_recorded_at: s.voiceClone.consentAt || null, pace: Number(lang.pace || 0.85) }
      : { type: 'bulbul', model: 'bulbul:v3', speaker: lang.speaker || 'ritu', pace: Number(lang.pace || 0.85) },
    speech_to_text: { model: 'saaras', mode: 'code-mix friendly', language: lang.code || 'hi-IN' },
    llm: { model: 'sarvam-105b-conversations' },
    greeting: greetingText,
    instruction,
    variables: {
      input: [
        { name: 'parent_name', default: p.name || '', llm_visible: true },
        { name: 'call_slot', default: 'morning', llm_visible: true },
        { name: 'med_schedule_today', default: medScheduleText(meds), llm_visible: true },
        { name: 'family_message', default: '', llm_visible: true },
        { name: 'last_call_summary', default: 'No earlier call.', llm_visible: true },
      ],
      output,
    },
    call_goal: { successful_when: 'meds_taken is not unclear' },
    tools: [
      { type: 'transfer_call', name: 'transfer_to_family', when: 'red_flag is yes, or the parent asks to talk to family', to: me.phone || '+91XXXXXXXXXX' },
    ],
    hooks: {
      on_start: { method: 'POST', url: `${base}/hooks/on-start`, returns: ['parent_name', 'call_slot', 'med_schedule_today', 'family_message', 'last_call_summary'] },
      on_end: { method: 'POST', url: `${base}/hooks/on-end`, sends: ['output variables', 'transcript', 'recording reference'] },
    },
    campaign: {
      contact: { name: p.name || '', phone: p.phone || '+91XXXXXXXXXX' },
      days: list(sch.days).map((d) => days[d]),
      times: list(sch.times),
      timezone: 'Asia/Kolkata',
      retries: Number(sch.retries ?? 2),
      retry_gap_minutes: Number(sch.retryGap ?? 15),
      alert_family_after_missed_attempts: true,
    },
    safety: SAFETY_RULES,
  };
}

// Values returned by the on-start hook for one call.
export function onStartVariables(s, slot) {
  const meds = confirmedMeds(s);
  const due = slot ? medsForSlot(meds, slot) : meds;
  const last = list(s.calls).find((c) => c.status === 'completed');
  const msg = list(s.messages).filter((m) => m.status === 'queued').map((m) => m.text).filter(Boolean).join(' ');
  return {
    parent_name: (s.parent || {}).name || '',
    call_slot: slot || 'morning',
    med_schedule_today: meds.length && !due.length ? 'No medicines are due on this call.' : medScheduleText(due),
    family_message: msg,
    last_call_summary: last ? last.summary : 'No earlier call.',
  };
}

const uid = () => Math.random().toString(36).slice(2, 10);

// Without a key, sample calls get illustrative scores shaped like the
// Sarvam Decisions (sarvam-prism) answer, marked source: 'sample'.
export function sampleDecisions(v) {
  const yes = (x) => String(x || '').toLowerCase() === 'yes';
  const red = yes(v.red_flag), missed = !!String(v.missed_meds || '').trim(), lonely = yes(v.wants_callback) || v.mood === 'low';
  const req = String(v.purchase_request || '');
  const urg = red ? 2.9 : missed && lonely ? 1.6 : missed || lonely ? 1.1 : 0.2;
  const labels = ['no follow-up needed', 'this week', 'today', 'right now'];
  return {
    source: 'sample',
    redFlag: red ? 0.94 : 0.04,
    missedDose: missed ? 0.91 : 0.06,
    wantsFamily: lonely ? 0.83 : 0.12,
    urgency: { score: urg, label: labels[Math.round(urg)] },
    requestKind: !req ? (lonely ? 'visit' : 'none') : /tab|strip|medicine|metformin/i.test(req) ? 'medicine' : /glasses|phone/i.test(req) ? 'household' : 'groceries',
  };
}

// Turns an on-end payload into { call, alerts, requests }. Accepts the shapes
// we expect from Sarvam's on-end hook: variables at the top level, or under
// output_variables / variables / collected_fields / extracted_variables.
export function processCallEnd(payload, s) {
  const v = Object.assign({}, payload.output_variables, payload.variables, payload.collected_fields, payload.extracted_variables, payload);
  const yes = (x) => String(x || '').toLowerCase() === 'yes';
  const now = payload.ended_at || new Date().toISOString();
  const missed = String(v.missed_meds || '').split(',').map((x) => x.trim()).filter(Boolean);
  const call = {
    id: payload.call_id || 'call_' + uid(),
    at: now,
    slot: v.call_slot || payload.call_slot || '',
    status: payload.status || 'completed',
    durationSec: Number(payload.duration || payload.duration_seconds || 0),
    language: payload.language || (s.language || {}).code || '',
    medsTaken: v.meds_taken || 'unclear',
    missed,
    mood: v.mood || 'unclear',
    sleepAppetite: v.sleep_appetite || '',
    pain: v.pain || '',
    bp: v.bp_reading || '',
    sugar: v.sugar_reading || '',
    redFlag: yes(v.red_flag),
    redFlagDetail: v.red_flag_detail || '',
    messageForFamily: v.message_for_family || '',
    wantsCallback: yes(v.wants_callback),
    summary: v.summary || 'Call finished. No summary was returned.',
    transcript: Array.isArray(payload.transcript) ? payload.transcript : [],
    recording: payload.recording_url || '',
    simulated: !!payload.simulated,
    summaryTranslated: payload.summary_translated || '',
    // Never show made-up scores on a real call.
    decisions: payload.decisions || (payload.simulated ? sampleDecisions(v) : null),
  };
  const dz = call.decisions || {};
  const agentCaughtIt = call.redFlag;
  if (!call.redFlag && dz.redFlag > 0.6) { call.redFlag = true; call.redFlagDetail = call.redFlagDetail || call.pain || 'Decisions scored a likely red flag from the transcript.'; }
  if (!call.wantsCallback && dz.wantsFamily > 0.7) call.wantsCallback = true;
  const alerts = [];
  const name = (s.parent || {}).callName || (s.parent || {}).name || 'Your parent';
  if (call.status !== 'completed') {
    alerts.push({ level: 'warning', title: `${name} did not answer`, detail: `The ${call.slot || ''} call was not answered after all retries.` });
  }
  if (call.redFlag) {
    alerts.push({ level: 'critical', title: 'Red flag on the call', detail: agentCaughtIt
      ? `${name} said: "${call.redFlagDetail || 'a warning sign'}". The agent told them to call 112 and transferred the call to you.`
      : `${call.redFlagDetail} The agent did not catch this during the call, so it may not have mentioned 112 or transferred the call. Call ${name} now.` });
  }
  if (missed.length) {
    const prevMissed = list(s.calls).filter((c) => c.status === 'completed').slice(0, 1).flatMap((c) => c.missed || []);
    const twice = missed.filter((m) => prevMissed.includes(m));
    alerts.push({
      level: twice.length ? 'critical' : 'warning',
      title: twice.length ? `Missed two doses in a row: ${twice.join(', ')}` : `Missed: ${missed.join(', ')}`,
      detail: 'Reported by your parent on the call. The agent did not give any advice about it.',
    });
  }
  if (call.wantsCallback || call.mood === 'low') {
    alerts.push({ level: 'nudge', title: `${name} would like to hear from you`, detail: call.mood === 'low' ? 'They sounded low today. A short call from you may help.' : 'They asked for someone to call.' });
  }
  if (call.status === 'completed' && call.medsTaken === 'unclear') {
    alerts.push({ level: 'info', title: 'Some answers were unclear', detail: 'The agent could not tell for sure whether the medicines were taken. Worth checking with them.' });
  }
  const requests = String(v.purchase_request || '').split(';').map((x) => x.trim()).filter(Boolean).map((item) => ({
    id: 'req_' + uid(), at: now, item, status: 'new', callId: call.id,
    kind: /tablet|tab\b|medicine|strip|syrup|capsule|insulin|inhaler|metformin|aspirin|atorva|clopi|metop/i.test(item) ? 'medicine' : 'household',
  }));
  return {
    call,
    alerts: alerts.map((a) => ({ id: 'al_' + uid(), at: now, callId: call.id, read: false, ...a })),
    requests,
  };
}
