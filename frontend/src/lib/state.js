// Pure helpers over the app state. The shape matches data/store.json.
import { LANGUAGES, TIMINGS, processCallEnd } from './agent.js';
import { SAMPLE_CALL_PAYLOADS, SAMPLE_DISCHARGE, SAMPLE_DISCHARGE_TEXT, SAMPLE_MEDICINES, SAMPLE_PRESCRIPTION_TEXT, sampleSetup } from './sample.js';

export const uid = () => crypto.randomUUID().slice(0, 8);
export const langName = (code) => LANGUAGES.find((l) => l.code === code)?.name || code;
export const formatDate = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
};
export const parentCall = (s) => s.parent.callName || s.parent.name || 'your parent';
export const botName = (s) => s.purpose.botName || 'Saathi';
export const usesClone = (s) => s.language.voiceMode === 'clone' && !!s.voiceClone.voiceId;

export const blank = () => ({
  purpose: { presets: [], goal: '', botName: 'Saathi' }, parent: {}, me: { summaryLanguage: 'en-IN' },
  documents: [], medicines: [], medsConfirmed: false, discharge: { diagnosis: '', warningSigns: [], followUp: '' },
  language: { code: 'hi-IN', pace: 0.85, voiceMode: 'stock', speaker: 'ritu' }, voiceClone: { consent: false },
  style: { greeting: '', tone: 'warm', addressAs: 'aap', phrases: '' },
  schedule: { days: [0, 1, 2, 3, 4, 5, 6], times: ['09:30', '20:30'], retries: 2, retryGap: 15 },
  messages: [], calls: [], alerts: [], requests: [], built: false,
});

export const sampleMedicines = () => SAMPLE_MEDICINES.map((m) => ({ ...m, id: uid() }));
export const sampleDocuments = () => [
  { id: uid(), name: 'Sample prescription.txt', kind: 'prescription', source: 'sample', text: SAMPLE_PRESCRIPTION_TEXT },
  { id: uid(), name: 'Sample discharge summary.txt', kind: 'discharge', source: 'sample', text: SAMPLE_DISCHARGE_TEXT },
];

export function withSamples() {
  const setup = sampleSetup();
  let s = {
    ...blank(), ...setup, style: { ...setup.style, phrases: setup.style.phrases.join('\n') },
    medicines: sampleMedicines(), medsConfirmed: true, discharge: { ...SAMPLE_DISCHARGE }, documents: sampleDocuments(),
    sample: true, built: true,
  };
  for (const p of SAMPLE_CALL_PAYLOADS) s = applyCallEnd(s, p);
  s.messages = [{ id: uid(), at: new Date(Date.now() - 36e5).toISOString(), kind: 'text', status: 'queued', text: 'Ma, main Sunday ko aa raha hoon. Apna dhyan rakhna.', original: 'Ma, I am coming on Sunday. Take care.' }];
  return s;
}

// Saved data over defaults, so a missing section never breaks a screen.
export function hydrate(saved) {
  const base = blank();
  const out = { ...base, ...saved };
  for (const k of Object.keys(base)) {
    if (Array.isArray(base[k])) out[k] = Array.isArray(out[k]) ? out[k] : base[k];
    else if (typeof base[k] === 'object') out[k] = { ...base[k], ...saved[k] };
  }
  if (Array.isArray(out.style.phrases)) out.style.phrases = out.style.phrases.join('\n');
  return out;
}

export function applyCallEnd(s, payload) {
  const { call, alerts, requests } = processCallEnd(payload, s);
  return {
    ...s, calls: [call, ...s.calls], alerts: [...alerts, ...s.alerts], requests: [...requests, ...s.requests],
    messages: call.status === 'completed' ? s.messages.map((m) => (m.status === 'queued' ? { ...m, status: 'played', playedAt: call.at } : m)) : s.messages,
  };
}

// Folds in calls the hooks recorded on the server. Returns the same object when nothing is new.
export function mergeUpdates(s, remote) {
  const next = { ...s };
  let changed = false;
  for (const k of ['calls', 'alerts', 'requests']) {
    const known = new Set(s[k].map((x) => x.id));
    const fresh = (remote[k] || []).filter((x) => !known.has(x.id));
    if (fresh.length) { next[k] = [...fresh, ...s[k]]; changed = true; }
  }
  const played = new Map((remote.messages || []).filter((m) => m.status === 'played').map((m) => [m.id, m.playedAt]));
  if (s.messages.some((m) => m.status === 'queued' && played.has(m.id))) {
    next.messages = s.messages.map((m) => (m.status === 'queued' && played.has(m.id) ? { ...m, status: 'played', playedAt: played.get(m.id) } : m));
    changed = true;
  }
  return changed ? next : s;
}

export const getPath = (o, path) => path.split('.').reduce((x, k) => x?.[k], o);
export function setPath(o, path, value) {
  const [k, ...rest] = path.split('.');
  const copy = Array.isArray(o) ? [...o] : { ...o };
  copy[k] = rest.length ? setPath(copy[k] ?? {}, rest.join('.'), value) : value;
  return copy;
}

// What Sarvam read from a document. The family must check it again.
export function applyExtract(s, r) {
  const next = { ...s };
  const text = (x) => (x == null ? '' : String(x));
  if (Array.isArray(r.medicines) && r.medicines.length) {
    next.medicines = r.medicines.map((m) => ({
      id: uid(), name: text(m.name), dose: text(m.dose), withFood: text(m.withFood), purpose: text(m.purpose),
      timing: Array.isArray(m.timing) ? m.timing.filter((t) => TIMINGS.includes(t)) : [],
    }));
    next.medsConfirmed = false;
  }
  const d = r.discharge;
  if (d) {
    const signs = Array.isArray(d.warningSigns) ? d.warningSigns.filter(Boolean) : [];
    next.discharge = {
      diagnosis: text(d.diagnosis) || s.discharge.diagnosis, followUp: text(d.followUp) || s.discharge.followUp,
      warningSigns: signs.length ? signs : s.discharge.warningSigns,
    };
  }
  return next;
}

// ---------- schedule: always India time, wherever the family member lives ----------
const IST = 5.5 * 36e5, DAY = 864e5;
export function nextCall({ days = [], times = [] }, now = Date.now()) {
  const ist = new Date(now + IST);
  const midnight = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate());
  for (let d = 0; d < 8; d++) {
    const day = midnight + d * DAY;
    if (!days.includes((new Date(day).getUTCDay() + 6) % 7)) continue;
    for (const t of times.filter(Boolean).sort()) {
      const [h, m] = t.split(':').map(Number);
      const at = day + (h * 60 + m) * 6e4 - IST;
      if (at > now) return { at, daysAway: d };
    }
  }
  return null;
}
export function whenText(next) {
  if (!next) return 'Not scheduled';
  const o = { timeZone: 'Asia/Kolkata' };
  const day = ['Today', 'Tomorrow'][next.daysAway] || new Date(next.at).toLocaleDateString('en-IN', { ...o, weekday: 'long' });
  return `${day}, ${new Date(next.at).toLocaleTimeString('en-IN', { ...o, hour: 'numeric', minute: '2-digit' })}`;
}
export const slotFor = (t) => (t < '12:00' ? 'morning' : t < '16:00' ? 'afternoon' : t < '19:00' ? 'evening' : 'night');

export const STEPS = [
  { id: 'purpose', title: 'Purpose', ask: 'What should I look after, so your own calls can be about everything else?', done: (s) => s.purpose.presets.length > 0 },
  { id: 'parent', title: "Who I'll call", ask: 'Who will I be calling?', done: (s) => !!(s.parent.name && s.parent.phone) },
  { id: 'you', title: 'Your relationship', ask: 'And what is your relationship to them?', done: (s) => !!(s.me.name && s.me.relationship) },
  { id: 'docs', title: 'Prescriptions', ask: 'Please upload the prescriptions and the discharge summary.', done: (s) => s.medicines.length > 0 && s.medsConfirmed },
  { id: 'lang', title: 'Language and speed', ask: 'Which language should I speak, and how fast?', done: (s) => !!s.language.code },
  { id: 'voice', title: 'Your voice', ask: 'Say something for me, so I can learn your voice.', done: (s) => s.language.voiceMode !== 'clone' || !!s.voiceClone.voiceId },
  { id: 'style', title: 'How you talk', ask: 'How do you usually greet them and talk to them?', done: (s) => !!s.style.greeting },
  { id: 'schedule', title: 'Call schedule', ask: 'When should I call?', done: (s) => s.schedule.days.length > 0 && s.schedule.times.some(Boolean) },
  { id: 'build', title: 'Build the agent', ask: 'Here is everything. Shall I build your voice agent?', done: (s) => !!s.built },
];
