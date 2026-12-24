// Parent Care Voice Agent: zero-dependency Node 22 server.
// Serves the web app, keeps setup and call data in data/store.json,
// proxies Sarvam APIs with your own key, and exposes the Voice Agents hooks.
//
//   Add your key one of three ways (it is never stored in code):
//   1. a .env file next to this one with SARVAM_API_KEY=your_key   (see .env.example)
//   2. SARVAM_API_KEY=your_key node server.mjs
//   3. paste it in the app under Settings; it stays in your browser and is sent only to this local server
//   PORT=8787 PUBLIC_URL=https://your-tunnel.example node server.mjs
//
// Without a key, everything still works with sample data; Sarvam calls return 503.

import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAgentConfig, onStartVariables, processCallEnd } from './public/agent.js';
import { SAMPLE_RED_FLAG_PAYLOAD } from './public/sample.js';

const dir = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(dir, 'public');
const STORE = path.join(dir, 'data', 'store.json');
const PORT = Number(process.env.PORT || 8787);
// Read .env (KEY=value lines) without any dependency. Real env vars win.
try {
  for (const line of (await fs.readFile(path.join(dir, '.env'), 'utf8')).split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
} catch {}
const ENV_KEY = process.env.SARVAM_API_KEY || '';
let KEY = ENV_KEY; // per request: the browser's Settings key (x-sarvam-key header) or the env key
const SARVAM = 'https://api.sarvam.ai';
const HOOK_SECRET = process.env.HOOK_SECRET || ''; // optional shared secret for hooks

const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };

async function load() {
  try { return JSON.parse(await fs.readFile(STORE, 'utf8')); } catch { return {}; }
}
async function save(s) {
  await fs.mkdir(path.dirname(STORE), { recursive: true });
  await fs.writeFile(STORE + '.tmp', JSON.stringify(s, null, 2));
  await fs.rename(STORE + '.tmp', STORE);
}
function send(res, code, body) {
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}
async function body(req, limit = 25e6) {
  const chunks = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > limit) throw Object.assign(new Error('Body too large'), { code: 413 }); chunks.push(c); }
  const t = Buffer.concat(chunks).toString('utf8');
  return t ? JSON.parse(t) : {};
}
const needKey = () => { if (!KEY) throw Object.assign(new Error('No SARVAM_API_KEY set on the server. Running on sample data.'), { code: 503 }); };

async function sarvam(pathname, init = {}) {
  const r = await fetch(SARVAM + pathname, { ...init, headers: { 'api-subscription-key': KEY, ...(init.headers || {}) } });
  const text = await r.text();
  let json; try { json = JSON.parse(text); } catch { json = { raw: text }; }
  if (!r.ok) throw Object.assign(new Error((json.error && json.error.message) || json.message || `Sarvam returned ${r.status}`), { code: r.status, detail: json });
  return json;
}
const b64ToBlob = (b64, type) => new Blob([Buffer.from(b64.replace(/^data:[^,]+,/, ''), 'base64')], { type });

// Collect text out of Document AI results, whatever their exact shape.
function collectText(x, out = []) {
  if (!x) return out;
  if (typeof x === 'string') return out;
  if (Array.isArray(x)) { x.forEach((y) => collectText(y, out)); return out; }
  for (const [k, v] of Object.entries(x)) {
    if ((k === 'text' || k === 'content' || k === 'markdown') && typeof v === 'string') out.push(v);
    else if (typeof v === 'object') collectText(v, out);
  }
  return out;
}

async function parseDocument({ fileBase64, filename, mime, language }) {
  needKey();
  const fd = new FormData();
  fd.append('file', b64ToBlob(fileBase64, mime || 'application/pdf'), filename || 'document.pdf');
  fd.append('language', language || 'en-IN');
  fd.append('output_format', 'md');
  const job = await sarvam('/doc-ai/v1/job/parse', { method: 'POST', body: fd });
  const id = job.job_id;
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    const st = await sarvam(`/doc-ai/v1/job/${id}/status`);
    const s = String(st.status || st.job_state || '').toLowerCase();
    if (['completed', 'partially_completed'].includes(s)) break;
    if (['failed', 'rejected'].includes(s)) throw Object.assign(new Error('Sarvam Vision could not read this document.'), { code: 422, detail: st });
  }
  const results = await sarvam(`/doc-ai/v1/job/${id}/results`);
  return collectText(results).join('\n').trim();
}

async function chatJSON(system, user) {
  const r = await sarvam('/v2/chat/completions', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'sarvam-105b', temperature: 0.1, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
  });
  const text = r.choices?.[0]?.message?.content || '';
  const m = text.match(/\{[\s\S]*\}/);
  return m ? JSON.parse(m[0]) : {};
}

async function translate(text, source, target, mode) {
  if (!text) return '';
  const r = await sarvam('/translate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ input: String(text).slice(0, 1000), source_language_code: source, target_language_code: target, model: 'mayura:v1', mode: mode || 'modern-colloquial' }) });
  return r.translated_text || '';
}

const DECISIONS = {
  red_flag: { type: 'noul', instructions: 'Did the parent describe a medical red flag: chest pain or heaviness, breathlessness, fainting, a fall, sudden confusion, slurred speech, one-sided weakness, heavy bleeding, or an emergency?' },
  missed_dose: { type: 'noul', instructions: 'Did the parent say they missed or skipped any medicine?' },
  wants_family: { type: 'noul', instructions: 'Does the parent sound lonely or want a family member to call or visit?' },
  urgency: { type: 'score', instructions: 'How soon should the family follow up?', criteria: ['no follow-up needed', 'this week', 'today', 'right now'] },
  request_kind: { type: 'choice', instructions: 'What kind of request did the parent make, if any?', criteria: { none: 'No request', medicine: 'A medicine refill or medical supply', groceries: 'Food or groceries', household: 'Household item, glasses, phone, other things', visit: 'Wants a visit or a call' } },
};
async function decideCall(state) {
  const r = await sarvam('/v2/systemone', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'sarvam-prism', state, questions: DECISIONS }) });
  const a = r.answers || {};
  return {
    source: 'sarvam-prism',
    redFlag: a.red_flag?.noul ?? null,
    missedDose: a.missed_dose?.noul ?? null,
    wantsFamily: a.wants_family?.noul ?? null,
    urgency: a.urgency ? { score: a.urgency.score, label: a.urgency.legend?.[String(Math.round(a.urgency.score))] } : null,
    requestKind: a.request_kind?.choice ?? null,
  };
}

const EXTRACT = `You read Indian prescriptions and hospital discharge summaries. Return only JSON:
{"medicines":[{"name":"","dose":"","timing":["morning"|"afternoon"|"evening"|"night"],"withFood":"","purpose":""}],
 "discharge":{"diagnosis":"","warningSigns":[""],"followUp":""}}
Read 1-0-1 style as morning-afternoon-night. Copy names and doses exactly. Leave a field empty if it is not written. Do not add advice.`;

async function route(req, res, url) {
  const p = url.pathname;
  KEY = String(req.headers['x-sarvam-key'] || '').trim() || ENV_KEY;
  if (p.startsWith('/hooks/') && HOOK_SECRET && req.headers['x-hook-secret'] !== HOOK_SECRET) return send(res, 401, { error: 'bad hook secret' });

  if (p === '/api/status') return send(res, 200, { backend: true, sarvamKey: !!KEY, keySource: req.headers['x-sarvam-key'] ? 'browser' : ENV_KEY ? 'env' : 'none', publicUrl: process.env.PUBLIC_URL || `http://localhost:${PORT}` });

  if (p === '/api/state' && req.method === 'GET') return send(res, 200, await load());
  if (p === '/api/state' && req.method === 'PUT') { const s = await body(req); await save(s); return send(res, 200, { ok: true }); }

  if (p === '/api/check-key' && req.method === 'POST') {
    needKey();
    // Cheapest real call we know of: a tiny chat completion.
    await sarvam('/v2/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'sarvam-105b', max_tokens: 5, messages: [{ role: 'user', content: 'Say ok' }] }) });
    return send(res, 200, { ok: true });
  }

  if (p === '/api/agent-config') {
    const s = await load();
    return send(res, 200, buildAgentConfig(s, { baseUrl: process.env.PUBLIC_URL || `http://localhost:${PORT}` }));
  }

  if (p === '/api/documents/parse' && req.method === 'POST') {
    const b = await body(req);
    const text = b.text || (await parseDocument(b));
    const data = await chatJSON(EXTRACT, text.slice(0, 20000));
    return send(res, 200, { text, ...data });
  }

  if (p === '/api/tts' && req.method === 'POST') {
    needKey();
    const b = await body(req);
    if (b.voiceId) {
      const fd = new FormData();
      fd.append('voice_id', b.voiceId); fd.append('text', String(b.text).slice(0, 1000));
      if (b.language) fd.append('language_code', b.language);
      if (b.pace) fd.append('pace', String(b.pace));
      const r = await sarvam('/voices/clone', { method: 'POST', body: fd });
      return send(res, 200, { audio: r.audio_b64 || r.audio, mime: 'audio/wav' });
    }
    const r = await sarvam('/text-to-speech', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: String(b.text).slice(0, 2500), language_code: b.language || 'hi-IN', model: 'bulbul:v3', speaker: b.speaker || 'ritu', pace: Number(b.pace || 1) }),
    });
    return send(res, 200, { audio: r.audios?.[0], mime: 'audio/wav' });
  }

  if (p === '/api/voice/create' && req.method === 'POST') {
    needKey();
    const b = await body(req);
    if (!b.consent) return send(res, 400, { error: 'Consent is required: only clone your own voice.' });
    const fd = new FormData();
    fd.append('file', b64ToBlob(b.audioBase64, 'audio/wav'), 'my-voice.wav');
    fd.append('name', String(b.name || 'Family voice').slice(0, 100));
    fd.append('language', b.language || 'hi-IN');
    fd.append('style', 'conversational');
    const r = await sarvam('/voices/create', { method: 'POST', body: fd });
    return send(res, 200, { voiceId: r.data?.voice_id, referenceText: r.data?.reference_text });
  }

  // ---- Saaras speech to text (recordings, call audio; 30 s per REST request) ----
  if (p === '/api/stt' && req.method === 'POST') {
    needKey();
    const b = await body(req);
    const fd = new FormData();
    fd.append('file', b64ToBlob(b.audioBase64, b.mime || 'audio/wav'), 'audio.wav');
    fd.append('model', 'saaras:v4');
    fd.append('mode', b.mode || 'codemix');
    fd.append('language_code', b.language || 'unknown');
    const r = await sarvam('/speech-to-text', { method: 'POST', body: fd });
    return send(res, 200, { transcript: r.transcript || '', language: r.language_code || null });
  }

  // ---- Translate (Mayura), transliterate, language identification ----
  if (p === '/api/translate' && req.method === 'POST') {
    needKey();
    const b = await body(req);
    return send(res, 200, { text: await translate(b.text, b.source || 'auto', b.target || 'en-IN', b.mode) });
  }
  if (p === '/api/transliterate' && req.method === 'POST') {
    needKey();
    const b = await body(req);
    const r = await sarvam('/transliterate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ input: String(b.text).slice(0, 1000), source_language_code: b.source || 'en-IN', target_language_code: b.target || 'hi-IN', spoken_form: false }) });
    return send(res, 200, { text: r.transliterated_text || '' });
  }
  if (p === '/api/lid' && req.method === 'POST') {
    needKey();
    const b = await body(req);
    const r = await sarvam('/text-lid', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ input: String(b.text).slice(0, 1000) }) });
    return send(res, 200, { language: r.language_code || r.language || null, script: r.script_code || r.script || null });
  }

  // ---- Decisions (sarvam-prism): score a call ----
  if (p === '/api/decide' && req.method === 'POST') {
    needKey();
    const b = await body(req);
    return send(res, 200, await decideCall(b.state || b));
  }

  // ---- Sarvam 105B: polish the agent prompt, suggest greetings, summarise ----
  if (p === '/api/agent/polish' && req.method === 'POST') {
    needKey();
    const b = await body(req);
    const out = await chatJSON(`You improve voice-agent instructions for an AI that phones an elderly Indian parent for a family member. Keep every safety rule word for word. Keep it short, warm and clear. Return only JSON {"instruction":"...","greeting":"...","greeting_variants":["...","...","..."]}. Write greeting_variants in ${b.languageName || 'Hindi'}, in the family member's own style, each starting with their greeting and including the AI disclosure.`, JSON.stringify({ instruction: b.instruction, greeting: b.greeting, style: b.style }));
    return send(res, 200, out);
  }
  if (p === '/api/summarize' && req.method === 'POST') {
    needKey();
    const b = await body(req);
    const out = await chatJSON('Summarise a check-in call between an AI agent and an elderly parent for their family. Report only what was said, no medical advice. Return only JSON {"summary":"2-3 sentences in English"}.', JSON.stringify(b.transcript || b.text || ''));
    return send(res, 200, out);
  }

  // ---- Sarvam Voice Agents hooks ----
  if (p === '/hooks/on-start' && req.method === 'POST') {
    const b = await body(req).catch(() => ({}));
    const s = await load();
    const hour = new Date().toLocaleString('en-IN', { hour: 'numeric', hour12: false, timeZone: 'Asia/Kolkata' });
    const slot = b.call_slot || (hour < 12 ? 'morning' : hour < 16 ? 'afternoon' : hour < 19 ? 'evening' : 'night');
    const variables = onStartVariables(s, slot);
    return send(res, 200, { variables, ...variables });
  }
  if ((p === '/hooks/on-end' || p === '/api/simulate-call') && req.method === 'POST') {
    let b = await body(req).catch(() => ({}));
    if (p === '/api/simulate-call') b = { ...SAMPLE_RED_FLAG_PAYLOAD, ...b, call_id: 'sim_' + Date.now(), ended_at: new Date().toISOString() };
    const s = await load();
    if (KEY && !b.simulated) {
      // Real calls: score with Decisions, summarise with 105B if missing, translate for the family.
      const state = { variables: b.output_variables || b.variables || b, transcript: b.transcript || '' };
      try { b.decisions = await decideCall(state); } catch (e) { console.error('decisions', e.message); }
      const lang = (s.me || {}).summaryLanguage || 'en-IN';
      const v = b.output_variables || b.variables || b;
      try { if (!v.summary && b.transcript) v.summary = (await chatJSON('Summarise this check-in call for the family in 2-3 English sentences. Only report what was said. Return JSON {"summary":""}.', JSON.stringify(b.transcript))).summary; } catch {}
      try { if (v.summary && lang !== 'en-IN') b.summary_translated = await translate(v.summary, 'en-IN', lang); } catch {}
    }
    const out = processCallEnd(b, s);
    s.calls = [out.call, ...(s.calls || [])];
    s.alerts = [...out.alerts, ...(s.alerts || [])];
    s.requests = [...out.requests, ...(s.requests || [])];
    s.messages = (s.messages || []).map((m) => (m.status === 'queued' ? { ...m, status: 'played', playedAt: out.call.at } : m));
    await save(s);
    return send(res, 200, { ok: true, ...out });
  }
  return null;
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/hooks/')) {
      const handled = await route(req, res, url);
      if (handled === null) send(res, 404, { error: 'not found' });
      return;
    }
    const f = path.normalize(path.join(PUBLIC, url.pathname === '/' ? 'index.html' : url.pathname));
    if (!f.startsWith(PUBLIC)) return send(res, 403, { error: 'forbidden' });
    const data = await fs.readFile(f);
    res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' });
    res.end(data);
  } catch (e) {
    if (e.code === 'ENOENT') return send(res, 404, { error: 'not found' });
    console.error(e.message, e.detail || '');
    send(res, typeof e.code === 'number' ? e.code : 500, { error: e.message, detail: e.detail });
  }
}).listen(PORT, () => console.log(`Parent Care Voice Agent on http://localhost:${PORT}  (Sarvam key from .env or env: ${ENV_KEY ? 'set' : 'not set; paste one in Settings or run on sample data'})`));
