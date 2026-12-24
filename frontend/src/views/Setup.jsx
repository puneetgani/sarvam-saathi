import { useState } from 'react';
import { PURPOSES, RELATIONSHIPS, SAFETY_RULES, SPEAKERS, TIMINGS } from '../lib/agent.js';
import { play, readFile } from '../lib/audio.js';
import { SAMPLE_DISCHARGE, SAMPLE_DISCHARGE_TEXT, SAMPLE_PRESCRIPTION_TEXT } from '../lib/sample.js';
import { STEPS, applyExtract, formatDate, getPath, langName, nextCall, parentCall, sampleDocuments, sampleMedicines, slotFor, uid, whenText } from '../lib/state.js';
import { useApp } from '../store.jsx';
import { Action, Chips, Empty, Field, FileButton, LanguageSelect, PoweredBy, Recorder, Tag, Wave, useVoiceMessage } from '../ui.jsx';

const same = (values) => values.map((v) => [v, v]);

function VoiceAnswer({ path, label }) {
  const { sarvam, set, getState, toast } = useApp();
  return <Recorder maxSec={30} label={label} onAudio={async (audio) => {
    const { transcript } = await sarvam('/api/stt', { audioBase64: audio.dataUrl, mime: 'audio/wav', mode: 'translate' });
    if (!transcript) throw new Error('Saaras heard no speech. Try again.');
    set(path, [getPath(getState(), path), transcript].filter(Boolean).join(' '));
    toast('Saaras wrote down what you said.');
  }} />;
}

function Purpose() {
  return <>
    <p className="muted">Pick everything it should do on each call.</p>
    <Chips path="purpose.presets" multi label="Purposes" options={PURPOSES.map((p) => [p.id, p.label])} />
    <Field path="purpose.goal" label="In your own words, what is the goal?" area placeholder="e.g. Make sure Ma takes her heart medicines after the stent and tell me early if anything worries her." />
    <div style={{ marginTop: 8 }}><VoiceAnswer path="purpose.goal" label="Answer by voice" /></div>
    <PoweredBy ids={['saaras']} />
    <Field path="purpose.botName" label="What should the agent call itself?" placeholder="Saathi" />
  </>;
}

function Parent() {
  return <>
    <div className="fields">
      <Field path="parent.name" label="Their full name" /><Field path="parent.callName" label="What you call them" placeholder="Ma, Papa, Amma, Baba…" />
      <Field path="parent.age" label="Age" type="number" min="0" /><Field path="parent.phone" label="Phone number the agent calls" type="tel" placeholder="+91…" />
      <Field path="parent.city" label="City" /><Field path="parent.doctorName" label="Their doctor" />
      <Field path="parent.emergencyName" label="Emergency contact nearby" /><Field path="parent.emergencyPhone" label="Emergency contact's phone" type="tel" />
    </div>
    <Field path="parent.conditions" label="Health conditions" placeholder="High BP, diabetes, recent surgery…" />
    <Field path="parent.notes" label="Anything the agent should know" area placeholder="Hard of hearing, best time to call, things they enjoy talking about" />
  </>;
}

function You() {
  return <>
    <label>I am their…</label><Chips path="me.relationship" label="Relationship" options={same(RELATIONSHIPS)} />
    <div className="fields"><Field path="me.name" label="Your name" /><Field path="me.phone" label="Your phone, for red-flag transfers" type="tel" /><LanguageSelect path="me.summaryLanguage" label="Language for your news from home" /></div>
    <PoweredBy ids={['translate']} />
  </>;
}

function Medicines() {
  const { state: s, set, update } = useApp();
  // Any change to the list needs checking against the prescription again.
  const unconfirm = () => set('medsConfirmed', false);
  const input = (i, key, label) => <label>{label}<input type="text" aria-label={`${label}, medicine ${i + 1}`} value={s.medicines[i][key] || ''} onChange={(e) => { set(`medicines.${i}.${key}`, e.target.value); unconfirm(); }} /></label>;
  return <>
    <h3 style={{ marginTop: 18 }}>Medicines</h3>
    {s.medicines.length ? s.medicines.map((m, i) => (
      <div key={m.id || i} className="med">
        <div className="med-fields">{input(i, 'name', 'Medicine')}{input(i, 'dose', 'Dose')}{input(i, 'withFood', 'Food')}{input(i, 'purpose', 'For')}</div>
        <div className="row between">
          <Chips path={`medicines.${i}.timing`} multi label={`When to take ${m.name || 'this medicine'}`} options={same(TIMINGS)} onPick={unconfirm} />
          <Action kind="ghost" aria-label={`Remove ${m.name || 'medicine'}`} onClick={() => update((x) => ({ ...x, medsConfirmed: false, medicines: x.medicines.filter((_, j) => j !== i) }))}>Remove</Action>
        </div>
      </div>
    )) : <Empty>No medicines yet. Upload a prescription or use the sample.</Empty>}
    <div className="row" style={{ marginTop: 8 }}><Action kind="ghost" onClick={() => update((x) => ({ ...x, medsConfirmed: false, medicines: [...x.medicines, { id: uid(), name: '', dose: '', timing: ['morning'], withFood: '', purpose: '' }] }))}>Add a medicine</Action></div>
  </>;
}

function WarningSigns() {
  const { state, set } = useApp();
  const [text, setText] = useState(null); // while typing, so commas and spaces survive
  return <>
    <label htmlFor="signs">Warning signs to ask about <span className="muted">comma separated</span></label>
    <input id="signs" type="text" value={text ?? state.discharge.warningSigns.join(', ')} onBlur={() => setText(null)}
      onChange={(e) => { setText(e.target.value); set('discharge.warningSigns', e.target.value.split(',').map((x) => x.trim()).filter(Boolean)); }} />
  </>;
}

function Docs() {
  const { state: s, set, update, live, sarvam, toast } = useApp();
  const upload = (kind) => async (file) => {
    const doc = { id: uid(), name: file.name, kind, source: 'upload', text: '' };
    const add = (d) => update((x) => ({ ...x, documents: [...x.documents.filter((y) => y.source !== 'sample' && y.id !== d.id), d] }));
    if (!live) {
      add(doc);
      toast('Noted the file name. Reading it needs your Sarvam key (Vision). Use the sample to see how it works.');
      return;
    }
    if (file.size > 18e6) throw new Error('That file is too large. Use one under 18 MB.');
    toast('Sarvam Vision is reading the document. This can take up to a minute.');
    const r = await sarvam('/api/documents/parse', { fileBase64: await readFile(file), filename: file.name, mime: file.type, language: 'en-IN' });
    add({ ...doc, text: r.text });
    update((x) => applyExtract(x, r));
    toast('Done. Check the medicines below against the paper.');
  };
  const useSample = async () => {
    if (live) {
      const r = await sarvam('/api/documents/parse', { text: `${SAMPLE_PRESCRIPTION_TEXT}\n\n${SAMPLE_DISCHARGE_TEXT}` });
      update((x) => ({ ...applyExtract(x, r), documents: sampleDocuments() }));
      toast('Sarvam 105B read the sample. Check the list.');
    } else {
      update((x) => ({ ...x, documents: sampleDocuments(), medicines: sampleMedicines(), discharge: { ...SAMPLE_DISCHARGE }, medsConfirmed: false }));
      toast('Loaded the sample list. With your key, Sarvam reads it for real.');
    }
  };
  const types = 'image/*,application/pdf';
  return <>
    <div className="row"><FileButton accept={types} onFile={upload('prescription')}>Upload prescription</FileButton><FileButton kind="alt" accept={types} onFile={upload('discharge')}>Upload discharge summary</FileButton><Action kind="ghost" busy="Reading…" onClick={useSample}>Use the sample documents</Action></div>
    <PoweredBy ids={['vision', '105b']} />
    <p className="small muted">Use the sample (a fictional patient), not real patient papers, when you demo.</p>
    {s.documents.map((d) => <details key={d.id} className="card" style={{ marginTop: 8, padding: '10px 14px' }}><summary>{d.name} <Tag kind="new">{d.kind}</Tag> {d.source === 'sample' && <Tag kind="warning">sample</Tag>}</summary><pre>{d.text || 'Not read yet.'}</pre></details>)}
    <Medicines />
    <h3 style={{ marginTop: 18 }}>From the discharge summary</h3>
    <div className="fields"><Field path="discharge.diagnosis" label="Reason for hospital stay" /><Field path="discharge.followUp" label="Next follow-up" /></div>
    <WarningSigns />
    <label className="check"><input type="checkbox" checked={s.medsConfirmed} disabled={!s.medicines.length} onChange={(e) => set('medsConfirmed', e.target.checked)} /> I checked this list against the prescription. The agent only asks about medicines I confirmed.</label>
  </>;
}

function Language() {
  const { state: s, set, config, speak, sarvam } = useApp();
  const [native, setNative] = useState(null); // { of, language, text }
  const code = s.language.code, greeting = config.greeting;
  const shown = native?.of === greeting && native.language === code ? native.text : '';
  const convert = (path, extra) => async () => {
    const { text } = await sarvam(path, { text: greeting, target: code, ...extra });
    setNative({ of: greeting, language: code, text });
  };
  return <>
    <div className="fields">
      <LanguageSelect path="language.code" label={`Language I speak with ${parentCall(s)}`} />
      <div><label htmlFor="pace">Speech speed <span className="muted">{Number(s.language.pace).toFixed(2)}x</span></label><input id="pace" type="range" min="0.5" max="1.5" step="0.05" value={s.language.pace} onChange={(e) => set('language.pace', Number(e.target.value))} /><span className="small muted">Slower than 1x is easier for many older listeners.</span></div>
    </div>
    <p className="note">Calls you start from this app use this language. Speed and voice on real calls are set in Samvaad, on the agent's Speakers & voice page. Here they only change what you hear in the app.</p>
    <label>Whose voice should I use?</label>
    <Chips path="language.voiceMode" label="Voice" options={[['clone', 'My own cloned voice'], ['stock', 'A Sarvam voice']]} />
    {s.language.voiceMode === 'stock'
      ? <div style={{ maxWidth: 320 }}><label htmlFor="speaker">Sarvam voice</label><select id="speaker" value={s.language.speaker} onChange={(e) => set('language.speaker', e.target.value)}>{SPEAKERS.map((x) => <option key={x}>{x}</option>)}</select></div>
      : <p className="note">Your voice is set up in the next step. Every call still says it is an AI voice.</p>}
    <div className="card inset"><b>The greeting {parentCall(s)} will hear</b><p className="greeting">{greeting}</p>{shown && <p className="greeting" lang={code}>{shown}</p>}
      <div className="row"><Action busy="Playing…" onClick={() => speak(shown || greeting)}>Hear the greeting</Action><Action kind="alt" busy="Writing…" onClick={convert('/api/transliterate', { source: 'en-IN' })}>Write it in {langName(code)} script</Action><Action kind="alt" busy="Translating…" onClick={convert('/api/translate', { source: 'auto', mode: 'code-mixed' })}>Translate it into {langName(code)}</Action></div>
      <PoweredBy ids={['bulbul', 'clone', 'translit', 'translate']} /></div>
  </>;
}

function Voice() {
  const { state: s, set, update, config, speak, sarvam, toast } = useApp();
  const v = s.voiceClone;
  const script = s.language.code === 'hi-IN'
    ? 'Namaste, main bol raha hoon / bol rahi hoon. Aaj mausam bahut achha hai. Aapne khana kha liya? Dawai time par lena, aur apna dhyan rakhna. Main jaldi milne aaunga / aaungi.'
    : "Hello, it's me. The weather is lovely today. Have you eaten? Please take your medicines on time and look after yourself. I'll come and see you soon.";
  const recorded = (a) => {
    update((x) => ({ ...x, voiceClone: { consent: x.voiceClone.consent, sample: a.dataUrl, seconds: a.seconds, voiceId: '' } }));
    if (a.seconds < 8) toast('That clip is short. Sarvam suggests 10 to 15 seconds of clear speech.');
  };
  const create = async () => {
    const r = await sarvam('/api/voice/create', { audioBase64: v.sample, name: `${s.me.name || 'Family'} voice`, language: s.language.code, consent: v.consent });
    update((x) => ({ ...x, language: { ...x.language, voiceMode: 'clone' }, voiceClone: { ...x.voiceClone, voiceId: r.voiceId, referenceText: r.referenceText, consentAt: new Date().toISOString() } }));
    toast('Your voice clone is ready.');
  };
  return <>
    <label className="check"><input type="checkbox" checked={!!v.consent} onChange={(e) => {
      set('voiceClone.consent', e.target.checked);
      if (!e.target.checked) set('language.voiceMode', 'stock'); // no consent, no cloned voice
    }} /> This is my own voice. I agree to it being cloned only for calls to my parent, and every call will say it is an AI voice.</label>
    {v.consent ? <>
      <p style={{ marginTop: 12 }}>Read this aloud in a quiet room, for 10 to 15 seconds. Any language works: the clone speaks across languages.</p>
      <div className="script">{script}</div>
      <div style={{ marginTop: 10 }}><Recorder maxSec={15} label={v.sample ? 'Record again' : 'Start recording'} onAudio={recorded} /></div>
      {(v.sample || v.voiceId) && <div className="card inset">
        {v.sample && <div className="row"><Wave /><b>{v.seconds} s recorded</b><Action kind="ghost" onClick={() => play(v.sample)}>Play</Action></div>}
        <div className="row" style={{ marginTop: 10 }}>{v.voiceId
          ? <><Tag kind="good">Voice ready</Tag>{v.consentAt && <span className="small muted">Consent given {formatDate(v.consentAt)}</span>}<Action busy="Playing…" onClick={() => speak(config.greeting, { clone: true })}>Hear the greeting in my voice</Action></>
          : <><Action kind="gold" busy="Creating…" onClick={create}>Create my voice clone</Action><span className="small muted">Uses your Sarvam credits</span></>}</div>
        {v.referenceText && <p className="small muted" style={{ marginTop: 8 }}>Sarvam heard: "{v.referenceText}"</p>}
      </div>}
    </> : <p className="note">Tick the box first. Only clone your own voice.</p>}
    <PoweredBy ids={['clone', 'saaras']} />
    <p className="small muted">Prefer not to? Pick "A Sarvam voice" in the previous step.</p>
  </>;
}

function Style() {
  const { state: s, set, config, sarvam } = useApp();
  const [variants, setVariants] = useState([]);
  const saveHello = useVoiceMessage('Greeting in your voice');
  const suggest = async () => {
    const r = await sarvam('/api/agent/polish', { instruction: config.instruction, greeting: config.greeting, style: s.style, languageName: langName(s.language.code) });
    if (!Array.isArray(r.greeting_variants) || !r.greeting_variants.length) throw new Error('No suggestions came back. Try again.');
    setVariants(r.greeting_variants.map(String));
  };
  return <>
    <div className="fields"><Field path="style.greeting" label="How you greet them" placeholder="Hi Ma, namaste!" /><Field path="style.openingQuestion" label="Your first question" placeholder="Kaisi ho Ma? Abhi baat kar sakte hain?" /></div>
    <label>How you address them</label><Chips path="style.addressAs" label="How you address them" options={same(['aap', 'tum', 'tu', 'neenga', 'tumi', 'apni'])} />
    <label>Tone</label><Chips path="style.tone" label="Tone" options={same(['warm', 'playful', 'gentle', 'respectful', 'cheerful'])} />
    <Field path="style.phrases" label="Phrases you often use" hint="one per line" area placeholder={'apna dhyan rakhna\nkhana kha liya?'} />
    <div className="fields"><Field path="style.signoff" label="How you end a call" placeholder="Apna dhyan rakhna Ma" /><Field path="style.avoid" label="Things to avoid" placeholder="English medical words, rushing" /></div>
    <Field path="style.notes" label="Anything else about how you speak" area placeholder="I joke a little, I always ask about her garden…" />
    <div style={{ marginTop: 8 }}><VoiceAnswer path="style.notes" label="Describe it by voice" /></div>
    <div className="card inset"><b>Greetings in your style</b><p className="small muted">Sarvam 105B writes a few in {langName(s.language.code)}. Pick one to use. The app always adds the AI disclosure after it.</p>
      {variants.map((v) => <div key={v} className="row" style={{ margin: '6px 0' }}><span style={{ flex: 1 }}>{v}</span><Action kind="ghost" onClick={() => set('style.greeting', v)}>Use this</Action></div>)}
      <Action kind="alt" busy="Writing…" onClick={suggest}>Suggest greetings</Action><PoweredBy ids={['105b']} /></div>
    <div className="card inset"><b>Record your own hello</b><p className="small muted">Saved with your messages for {parentCall(s)}'s next call.</p><Recorder maxSec={20} label="Record a hello" onAudio={saveHello} /></div>
  </>;
}

function Schedule() {
  const { state: s, set } = useApp();
  const times = s.schedule.times;
  return <>
    <label>Days</label><Chips path="schedule.days" multi label="Days" className="days" options={['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d, i) => [i, d])} />
    <label>Times (India time)</label>
    {times.map((t, i) => <div key={i} className="row" style={{ marginBottom: 6 }}><input type="time" aria-label={`Call time ${i + 1}`} style={{ maxWidth: 160 }} value={t} onChange={(e) => set(`schedule.times.${i}`, e.target.value)} /><span className="muted small">{t && `${slotFor(t)} medicines`}</span><Action kind="ghost" onClick={() => set('schedule.times', times.filter((_, j) => j !== i))}>Remove</Action></div>)}
    <Action kind="alt" onClick={() => set('schedule.times', [...times, '13:30'])}>Add a time</Action>
    <div className="fields" style={{ maxWidth: 520 }}><Field path="schedule.retries" label="Retries if they don't pick up" type="number" min="0" /><Field path="schedule.retryGap" label="Minutes between retries" type="number" min="0" /></div>
    <p className="note">If every retry goes unanswered, you get an alert. Next call: <b>{whenText(nextCall(s.schedule))}</b>.</p>
    <PoweredBy ids={['agents']} />
  </>;
}

function Build() {
  const { state: s, set, toast } = useApp();
  const open = STEPS.slice(0, -1).filter((x) => !x.done(s));
  return <>
    {open.length ? <div className="alert warning"><h3>{open.length} step{open.length > 1 && 's'} still open</h3><p>{open.map((x) => x.title).join(', ')}. You can still build, and those parts will be left out.</p></div>
      : <div className="alert" style={{ borderColor: 'var(--ok)' }}><h3>Everything is ready</h3></div>}
    <h3>Safety rules built into every call</h3><ol className="rules">{SAFETY_RULES.map((r) => <li key={r}>{r}</li>)}</ol>
    <Action kind="gold" onClick={() => { set('built', true); location.hash = '#agent'; toast('Your voice agent is built.'); }}>Build the voice agent</Action>
  </>;
}

const VIEWS = { purpose: Purpose, parent: Parent, you: You, docs: Docs, lang: Language, voice: Voice, style: Style, schedule: Schedule, build: Build };
let lastStep = 0; // come back to the same question after visiting another screen

export default function Setup() {
  const { state, speak } = useApp();
  const [index, setIndex] = useState(lastStep);
  const go = (i) => { lastStep = i; setIndex(i); scrollTo(0, 0); };
  const step = STEPS[index], next = STEPS[index + 1], View = VIEWS[step.id];
  return <>
    <div className="head"><div><h1>Introduce Saathi to your family</h1><p>Answer a few questions. Saathi uses them to look after the check-ups, so your own calls can be about everything else.</p></div></div>
    <div className="wizard">
      <ol className="steps">{STEPS.map((x, i) => { const done = x.done(state); return <li key={x.id} className={done ? 'done' : ''}><button type="button" className={i === index ? 'on' : ''} aria-current={i === index ? 'step' : undefined} aria-label={`${x.title}${done ? ', done' : ''}`} onClick={() => go(i)}><span className="dot">{done ? '✓' : i + 1}</span><span className="lbl">{x.title}</span></button></li>; })}</ol>
      <section className="card">
        <div className="ask"><div className="av" aria-hidden="true">S</div><div><div className="bubble">{step.ask}</div><div style={{ marginTop: 6 }}><Action kind="ghost compact" busy="Playing…" onClick={() => speak(step.ask, { clone: false })}>Hear it</Action></div></div></div>
        <View key={step.id} />
        <div className="navrow"><button type="button" className="btn ghost" disabled={!index} onClick={() => go(index - 1)}>Back</button>{next && <button type="button" className="btn" onClick={() => go(index + 1)}>Next: {next.title}</button>}</div>
      </section>
    </div>
  </>;
}
