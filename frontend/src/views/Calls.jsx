import { blobToWav } from '../lib/audio.js';
import { botName, formatDate, langName, parentCall } from '../lib/state.js';
import { useApp } from '../store.jsx';
import { Action, Empty, Fact, FileButton, Head, PoweredBy, Tag } from '../ui.jsx';

function Scores({ d }) {
  if (!d) return null;
  const rows = [['Red flag', d.redFlag], ['Missed dose', d.missedDose], ['Wants family', d.wantsFamily]].filter(([, p]) => p != null);
  return (
    <div style={{ marginTop: 8 }}>
      <b className="small">Scores {d.source === 'sample' ? <Tag kind="warning">sample scores</Tag> : <Tag kind="good">from Sarvam Decisions</Tag>}</b>
      {rows.map(([label, p]) => {
        const pct = Math.round(p * 100);
        return <div key={label} className="row small" style={{ gap: 8 }}><span style={{ width: 110 }}>{label}</span><div className="bar" style={{ flex: 1 }}><i style={{ width: `${pct}%`, background: p > 0.6 ? 'var(--red)' : 'var(--ok)' }} /></div><span style={{ width: 44 }}>{pct}%</span></div>;
      })}
      {d.urgency && <p className="small" style={{ margin: '4px 0 0' }}>Follow up: <b>{d.urgency.label || d.urgency.score}</b>{d.requestKind && d.requestKind !== 'none' && <> · Request type: <b>{d.requestKind}</b></>}</p>}
    </div>
  );
}

function Call({ c }) {
  const { state, sarvam, update, toast, requireLive } = useApp();
  const mine = state.me.summaryLanguage || 'en-IN';
  const patch = (fn) => update((s) => ({ ...s, calls: s.calls.map((x) => (x.id === c.id ? { ...x, ...fn(x) } : x)) }));
  const score = async () => {
    const decisions = await sarvam('/api/decide', { state: { summary: c.summary, pain: c.pain, missed: c.missed, mood: c.mood, red_flag_detail: c.redFlagDetail, transcript: c.transcript } });
    patch(() => ({ decisions }));
  };
  const translate = async () => {
    const { text } = await sarvam('/api/translate', { text: c.summary, source: 'auto', target: mine });
    patch(() => ({ summaryTranslated: text }));
  };
  const transcribe = async (file) => {
    requireLive();
    const a = await blobToWav(file, { rate: 16000, maxSeconds: 30 });
    const r = await sarvam('/api/stt', { audioBase64: a.dataUrl, mime: 'audio/wav', mode: 'translate' });
    if (!r.transcript) throw new Error('Saaras heard no speech in that audio.');
    patch((x) => ({ transcript: [...x.transcript, { role: 'audio', text: r.transcript }] }));
    toast(a.fullSeconds > 30 ? 'Transcribed the first 30 seconds, the most one request takes.' : 'Saaras transcribed the audio.');
  };
  const meds = { all: 'good', unclear: 'info' }[c.medsTaken] || 'warning';
  return (
    <article className={`call ${c.redFlag ? 'red' : ''}`}>
      <div className="row between"><h3 style={{ margin: 0 }}>{formatDate(c.at)} · {c.slot || 'call'}</h3>
        <div className="row">{c.simulated && <Tag kind="warning">sample</Tag>}{c.status !== 'completed' && <Tag kind="warning">Not answered</Tag>}{c.redFlag && <Tag kind="critical">Red flag</Tag>}<Tag kind={meds}>Medicines: {c.medsTaken}</Tag><Tag kind="nudge">Mood: {c.mood}</Tag></div></div>
      <p style={{ margin: '8px 0' }}>{c.summary}</p>
      {c.summaryTranslated && <p style={{ margin: '8px 0' }}>{c.summaryTranslated}</p>}
      <div className="facts">
        <Fact label="Missed">{c.missed.join(', ')}</Fact><Fact label="BP (as said)">{c.bp}</Fact><Fact label="Sugar (as said)">{c.sugar}</Fact>
        <Fact label="Sleep and food">{c.sleepAppetite}</Fact><Fact label="Pain">{c.pain}</Fact><Fact label="Message for you">{c.messageForFamily}</Fact>
        <Fact label="Length">{c.durationSec ? `${Math.max(1, Math.round(c.durationSec / 60))} min` : ''}</Fact>
      </div>
      <Scores d={c.decisions} />
      {c.transcript.length > 0 && <details style={{ marginTop: 8 }}><summary>Transcript</summary><div className="transcript">{c.transcript.map((t, i) => (
        t.role === 'audio' ? <p key={i}><b className="small">From call audio, in English</b><br />{t.text}</p> : <p key={i} className={t.role === 'agent' ? 'agent' : 'parent'}>{t.text}</p>
      ))}</div></details>}
      <div className="row" style={{ marginTop: 8 }}>
        <Action kind="ghost" busy="Scoring…" onClick={score}>Score with Decisions</Action>
        {mine !== 'en-IN' && <Action kind="ghost" busy="Translating…" onClick={translate}>Translate into {langName(mine)}</Action>}
        <FileButton kind="ghost" accept="audio/*" busy="Transcribing…" onFile={transcribe}>Transcribe call audio</FileButton>
      </div>
    </article>
  );
}

export default function Calls() {
  const { state, callParent } = useApp();
  return <>
    <Head title="News from home" actions={<Action kind="gold" busy="Calling…" onClick={callParent}>Ask {botName(state)} to call {parentCall(state)} now</Action>}>What {parentCall(state)} shared on each check-in, so you know what to ask about when you call. The agent only reports; it never gives medical advice.</Head>
    <PoweredBy ids={['agents', '105b', 'prism', 'translate', 'saaras']} />
    {state.calls.length ? state.calls.map((c) => <Call key={c.id} c={c} />) : <Empty>No news yet. It appears here after each check-in call.</Empty>}
  </>;
}
