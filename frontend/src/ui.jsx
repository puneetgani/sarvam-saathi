import { useEffect, useId, useRef, useState } from 'react';
import { LANGUAGES } from './lib/agent.js';
import { blobToWav } from './lib/audio.js';
import { getPath } from './lib/state.js';
import { useApp } from './store.jsx';

export const APIS = [
  { id: 'vision', name: 'Sarvam Vision (Document AI)', model: 'Parse job', where: 'Reads uploaded prescriptions and discharge summaries' },
  { id: '105b', name: 'Sarvam 105B', model: 'sarvam-105b, sarvam-105b-conversations', where: 'Turns documents into a medicine list, polishes the agent prompt, suggests greetings in your style, summarises calls, runs the call itself' },
  { id: 'bulbul', name: 'Bulbul text to speech', model: 'bulbul:v3', where: 'Speaks the greeting and setup questions in the chosen language and speed' },
  { id: 'clone', name: 'Instant voice cloning', model: '/voices/create and /voices/clone', where: 'Your own voice, with your consent, for previews and calls' },
  { id: 'saaras', name: 'Saaras speech to text', model: 'saaras:v4, codemix mode', where: 'Transcribes voice answers in setup, your voice messages and call audio' },
  { id: 'translate', name: 'Mayura translate', model: 'mayura:v1, colloquial', where: "Puts your messages into your parent's language and call summaries into yours" },
  { id: 'translit', name: 'Transliterate', model: '/transliterate', where: 'Writes a Hinglish greeting like "Hi Ma, namaste" in native script' },
  { id: 'lid', name: 'Language identification', model: '/text-lid', where: 'Detects the language of messages before translating' },
  { id: 'prism', name: 'Decisions', model: 'sarvam-prism', where: 'Scores each call for red flags, missed doses, loneliness, urgency and request type' },
  { id: 'agents', name: 'Voice Agents', model: 'Agent, hooks, transfer, campaigns', where: 'Places the scheduled phone calls, loads medicines through the on-start hook and reports back through the on-end hook' },
];

export function PoweredBy({ ids }) {
  return (
    <div className="row small muted" style={{ gap: 6, margin: '8px 0' }}>Powered by {ids.map((id) => {
      const a = APIS.find((x) => x.id === id);
      return <a key={id} className="tag t-new" href="#sarvam" title={a.where}>{a.name}</a>;
    })}</div>
  );
}

export const Tag = ({ kind, children }) => <span className={`tag t-${kind}`}>{children}</span>;
export const Empty = ({ children }) => <div className="empty">{children}</div>;
export const Fact = ({ label, children }) => (children ? <div><b>{label}</b>{children}</div> : null);
export function Head({ title, children, actions }) {
  return <div className="head"><div><h1>{title}</h1><p>{children}</p></div>{actions && <div className="row">{actions}</div>}</div>;
}
export function Wave({ bars = 28 }) {
  return <div className="wave" aria-hidden="true">{Array.from({ length: bars }, (_, i) => <i key={i} style={{ height: 10 + Math.round(28 * Math.abs(Math.sin(i * 1.7))) }} />)}</div>;
}

// Runs an async task once at a time and shows any error to the user.
function useTask(fn) {
  const { toast } = useApp();
  const [busy, setBusy] = useState(false);
  const run = async (...args) => {
    if (busy) return;
    setBusy(true);
    try { await fn(...args); } catch (e) { toast(e.message); } finally { setBusy(false); }
  };
  return [busy, run];
}

export function Action({ onClick, busy: busyLabel, kind = '', disabled, children, ...rest }) {
  const [busy, run] = useTask(onClick);
  return <button type="button" className={`btn ${kind}`} disabled={busy || disabled} onClick={() => run()} {...rest}>{busy && busyLabel ? busyLabel : children}</button>;
}

export function FileButton({ accept, onFile, kind = '', busy: busyLabel = 'Reading…', children }) {
  const [busy, run] = useTask(onFile);
  return (
    <label className={`btn file ${kind}`}>{busy ? busyLabel : children}
      <input type="file" accept={accept} disabled={busy} onChange={(e) => { const f = e.target.files[0]; e.target.value = ''; if (f) run(f); }} />
    </label>
  );
}

export function Field({ path, label, hint, area, type = 'text', ...rest }) {
  const { state, set } = useApp();
  const id = useId();
  const change = (e) => set(path, type === 'number' && e.target.value !== '' ? Number(e.target.value) : e.target.value);
  const props = { id, value: getPath(state, path) ?? '', onChange: change, ...rest };
  return <div><label htmlFor={id}>{label}{hint && <span className="muted"> {hint}</span>}</label>{area ? <textarea {...props} /> : <input type={type} {...props} />}</div>;
}

export function LanguageSelect({ path, label }) {
  const { state, set } = useApp();
  const id = useId();
  return <div><label htmlFor={id}>{label}</label><select id={id} value={getPath(state, path)} onChange={(e) => set(path, e.target.value)}>{LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}</select></div>;
}

// options: [value, label] pairs. With multi, the stored value is a list.
export function Chips({ path, options, multi, label, onPick, className = 'chips', style }) {
  const { state, set } = useApp();
  const current = getPath(state, path);
  const isOn = (v) => (multi ? (current || []).includes(v) : current === v);
  const pick = (v) => {
    set(path, !multi ? v : isOn(v) ? current.filter((x) => x !== v) : [...(current || []), v]);
    onPick?.();
  };
  return <div className={className} style={style} role="group" aria-label={label}>{options.map(([v, text]) => (
    <button key={v} type="button" className={`chip ${isOn(v) ? 'on' : ''}`} aria-pressed={isOn(v)} onClick={() => pick(v)}>{text}</button>
  ))}</div>;
}

export function Recorder({ maxSec, label, onAudio }) {
  const { toast } = useApp();
  const [phase, setPhase] = useState('idle'); // idle, recording, working
  const [seconds, setSeconds] = useState(0);
  const [blocked, setBlocked] = useState(false);
  const recorder = useRef(null), alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; if (recorder.current?.state === 'recording') recorder.current.stop(); };
  }, []);
  useEffect(() => {
    if (phase !== 'recording') return undefined;
    const started = Date.now();
    const tick = setInterval(() => {
      const s = (Date.now() - started) / 1000;
      setSeconds(Math.floor(s));
      if (s >= maxSec && recorder.current.state === 'recording') recorder.current.stop();
    }, 250);
    return () => clearInterval(tick);
  }, [phase, maxSec]);

  const deliver = async (blob) => {
    setPhase('working');
    try { await onAudio(await blobToWav(blob)); } catch (e) { toast(e.message); }
    if (alive.current) setPhase('idle');
  };
  const start = async () => {
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch { setBlocked(true); return; }
    if (!alive.current) { stream.getTracks().forEach((t) => t.stop()); return; }
    const mr = new MediaRecorder(stream);
    const chunks = [];
    mr.ondataavailable = (e) => chunks.push(e.data);
    mr.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      if (alive.current) deliver(new Blob(chunks, { type: mr.mimeType })); // leaving the page discards it
    };
    recorder.current = mr;
    mr.start();
    setSeconds(0);
    setPhase('recording');
  };

  if (phase === 'recording') {
    return <div className="rec"><span className="recdot" /><b>Recording</b><span>{seconds} s</span><span className="muted small">stops at {maxSec} s</span><button type="button" className="btn" onClick={() => recorder.current.stop()}>Stop</button></div>;
  }
  return (
    <div className="rec">
      <button type="button" className="btn gold" disabled={phase === 'working'} onClick={start}>{phase === 'working' ? 'Working…' : label}</button>
      <span className="muted small">or</span>
      <FileButton kind="ghost" accept="audio/*" onFile={deliver}>Upload audio</FileButton>
      {blocked && <span className="small muted">The microphone isn't available. Allow it in your browser, or upload a recording.</span>}
    </div>
  );
}

export function CopyBlock({ title, text }) {
  const { toast } = useApp();
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); } catch { throw new Error('Copy was blocked here. Select the text and copy it.'); }
    toast('Copied.');
  };
  return <><div className="copyhead"><h3>{title}</h3><Action kind="ghost" onClick={copy} aria-label={`Copy ${title}`}>Copy</Action></div><pre tabIndex={0}>{text}</pre></>;
}

// Saves a recording as a queued message, with Saaras writing down what was said.
export function useVoiceMessage(note = '') {
  const { sarvam, live, update, toast } = useApp();
  return async (audio) => {
    const m = { id: crypto.randomUUID().slice(0, 8), at: new Date().toISOString(), kind: 'voice', audio: audio.dataUrl, seconds: audio.seconds, status: 'queued', text: '', note };
    let problem = '';
    if (!live) problem = 'Saved. Add your Sarvam key so the agent can pass on what you said.';
    else if (audio.seconds > 30) problem = 'Saved, but Saaras takes up to 30 seconds, so it has no transcript.';
    else {
      try {
        const r = await sarvam('/api/stt', { audioBase64: audio.dataUrl, mime: 'audio/wav', mode: 'codemix' });
        Object.assign(m, { text: r.transcript, detected: r.language });
      } catch (e) { problem = `Saved, but Saaras could not transcribe it: ${e.message}`; }
    }
    update((s) => ({ ...s, messages: [m, ...s.messages] }));
    toast(problem || 'Saved for the next call.');
  };
}
