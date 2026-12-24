import { useState } from 'react';
import { play } from '../lib/audio.js';
import { formatDate, langName, parentCall, uid } from '../lib/state.js';
import { useApp } from '../store.jsx';
import { Action, Empty, Head, PoweredBy, Recorder, Tag, useVoiceMessage } from '../ui.jsx';

export default function Messages() {
  const { state: s, sarvam, requireLive, update, toast, speak } = useApp();
  const [draft, setDraft] = useState('');
  const [translated, setTranslated] = useState(null); // { of, language, text }
  const saveVoice = useVoiceMessage();
  const who = parentCall(s), language = s.language.code;
  // A translation only counts for the exact words and language it was made for.
  const current = translated?.of === draft && translated.language === language ? translated.text : '';

  const translate = async () => {
    if (!draft.trim()) throw new Error('Type a message first.');
    requireLive();
    const found = await sarvam('/api/lid', { text: draft }).catch(() => ({}));
    const { text } = await sarvam('/api/translate', { text: draft, source: found.language || 'auto', target: language, mode: 'modern-colloquial' });
    setTranslated({ of: draft, language, text });
  };
  const send = () => {
    const original = draft.trim();
    if (!original) throw new Error('Type a message first.');
    update((x) => ({ ...x, messages: [{ id: uid(), at: new Date().toISOString(), kind: 'text', original, text: current || original, status: 'queued' }, ...x.messages] }));
    setDraft('');
    toast('Added. The agent passes it on during the next call.');
  };
  return <>
    <Head title={`Messages to ${who}`}>A few words from you between your own calls. The agent passes them on during the next check-in, in {langName(language)}.</Head>
    <div className="two">
      <section className="card">
        <label htmlFor="msg">Type a message</label>
        <textarea id="msg" maxLength={1000} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Ma, I'm coming on Sunday. Did the new glasses arrive?" />
        {current && <p className="note">In {langName(language)}: {current}</p>}
        <div className="row" style={{ marginTop: 8 }}><Action kind="alt" busy="Translating…" onClick={translate}>Translate into {langName(language)}</Action><Action onClick={send}>Add to next call</Action></div>
        <PoweredBy ids={['lid', 'translate', 'bulbul']} />
        <h3 style={{ marginTop: 20 }}>Or record it in your voice</h3>
        <Recorder maxSec={30} label="Record a message" onAudio={saveVoice} />
        <PoweredBy ids={['saaras']} />
      </section>
      <section><h3>Queued and played</h3>
        {s.messages.length ? s.messages.map((m) => (
          <div key={m.id} className="card item">
            <div className="row between"><Tag kind={m.status === 'queued' ? 'warning' : 'good'}>{m.status === 'queued' ? 'For the next call' : `Played ${formatDate(m.playedAt || m.at)}`}</Tag><span className="small muted">{formatDate(m.at)}</span></div>
            {m.note && <b>{m.note}</b>}
            <p style={{ margin: '6px 0' }}>{m.text || 'Voice message, no transcript'}</p>
            {m.original && m.original !== m.text && <p className="small muted" style={{ margin: 0 }}>You wrote: {m.original}</p>}
            <div className="row">
              {m.audio ? <Action kind="ghost" onClick={() => play(m.audio)}>Play</Action> : m.text && <Action kind="ghost" busy="Playing…" onClick={() => speak(m.text)}>Hear it as {who} will</Action>}
              {m.status === 'queued' && <Action kind="ghost" onClick={() => update((x) => ({ ...x, messages: x.messages.filter((y) => y.id !== m.id) }))}>Remove</Action>}
            </div>
          </div>
        )) : <Empty>Nothing queued.</Empty>}
      </section>
    </div>
  </>;
}
