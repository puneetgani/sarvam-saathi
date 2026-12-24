import { useState } from 'react';
import { onStartVariables } from '../lib/agent.js';
import { langName } from '../lib/state.js';
import { useApp } from '../store.jsx';
import { Action, CopyBlock, Fact, Head, PoweredBy, Tag } from '../ui.jsx';

const SAMVAAD = 'https://indus.sarvam.ai/samvaad/home';
const SETTINGS = {
  SARVAM_AGENTS_KEY: 'the Samvaad API key, from Settings, API Key (not your normal Sarvam key)', SARVAM_ORG_ID: 'organisation ID, from the Samvaad address bar or Settings',
  SARVAM_WORKSPACE_ID: 'workspace ID, from the same place', SARVAM_AGENT_ID: "the agent's ··· menu, Copy agent ID",
  SARVAM_AGENT_VERSION: 'the committed version number, such as 1', SARVAM_CONNECTION_ID: "the phone connection's ID",
  SARVAM_AGENT_PHONE: 'the number the agent calls from, with +91',
};

function RealCalls() {
  const { server } = useApp();
  const { missing = Object.keys(SETTINGS), error } = server.calling || {};
  return (
    <section className="card" style={{ margin: '16px 0' }}>
      <div className="row between"><h2 style={{ margin: 0 }}>Real calls, placed by Sarvam</h2>{missing.length ? <Tag kind="warning">Not set up yet</Tag> : error ? <Tag kind="critical">Problem</Tag> : <Tag kind="good">Settings filled in</Tag>}</div>
      {missing.length > 0 ? <ol>
        <li>In <a href={SAMVAAD} target="_blank" rel="noreferrer">Samvaad</a>, create an agent. Paste in the greeting and instruction below, add the input and output variables, then commit a version.</li>
        <li>Under Deploy, Phone Numbers, rent a number or connect your own.</li>
        <li>Add these to the <code>.env</code> file, then restart the backend and reload this page:
          <ul>{missing.map((name) => <li key={name}><code>{name}</code>: {SETTINGS[name]}</li>)}</ul></li>
      </ol> : <p>Press the call button on Home to ring your parent now. For scheduled calls, start a campaign for this agent in <a href={SAMVAAD} target="_blank" rel="noreferrer">Samvaad</a>. Both kinds show up in News from home.</p>}
      {error && <p className="small">Last problem reading calls from Sarvam: {error}</p>}
      <p className="small muted" style={{ margin: 0 }}>Calls and rented numbers use your Sarvam credits. If you change the setup here, update the agent in Samvaad too.</p>
    </section>
  );
}

export default function Agent() {
  const { state, config, sarvam } = useApp();
  const [polished, setPolished] = useState(null);
  const source = JSON.stringify([config.greeting, config.instruction]);
  const active = polished?.source === source ? polished : null; // setup changed: the polished text is out of date
  const c = active ? { ...config, greeting: active.greeting, instruction: active.instruction } : config;
  const polish = async () => {
    const r = await sarvam('/api/agent/polish', { instruction: config.instruction, greeting: config.greeting, style: state.style, languageName: langName(state.language.code) });
    setPolished({ source, greeting: r.greeting, instruction: r.instruction });
  };
  return <>
    <Head title="Your voice agent" actions={<><Action kind="alt" busy="Polishing…" onClick={polish}>Polish with Sarvam 105B</Action><a className="btn ghost" href="#setup">Edit setup</a></>}>Built from your setup. Paste each part into the matching section of the agent in Sarvam's Voice Agents canvas.</Head>
    <PoweredBy ids={['agents', '105b', 'bulbul', 'saaras', 'clone']} />
    <RealCalls />
    <div className="facts">
      <Fact label="Language">{c.language.name}</Fact>
      <Fact label="Voice">{c.voice.type === 'cloned' ? `Your clone (${c.voice.voice_id})` : `${c.voice.speaker}, ${c.voice.model}`}</Fact>
      <Fact label="Speed">{c.voice.pace}x</Fact>
      <Fact label="Calls">{c.campaign.days.join(', ') || 'no days'}, {c.campaign.times.join(' and ') || 'no times'}</Fact>
      <Fact label="Retries">{c.campaign.retries}, {c.campaign.retry_gap_minutes} min apart</Fact>
    </div>
    <div className="alert critical"><h3>Safety rules in every call</h3><p style={{ margin: 0 }}>AI disclosure at the start, no medical advice, red flags go to 112 and to you, unclear answers go to you, no money or OTPs. They are the last section of the instruction below.</p></div>
    {active && <div className="note">Showing Sarvam 105B's polished version. Read it before you use it. <Action kind="ghost compact" onClick={() => setPolished(null)}>Show the original</Action></div>}
    <CopyBlock title="Greeting" text={c.greeting} />
    <CopyBlock title="Instruction (system prompt)" text={c.instruction} />
    <h3>Output variables the agent fills after each call</h3>
    <div className="scroll"><table className="stack"><thead><tr><th>Name</th><th>Type</th><th>What to extract</th></tr></thead><tbody>
      {c.variables.output.map((v) => <tr key={v.name}><td data-l="Name"><code>{v.name}</code></td><td data-l="Type">{v.type}{v.values && `: ${v.values.join(', ')}`}</td><td data-l="Extract">{v.prompt}</td></tr>)}
    </tbody></table></div>
    <h3>Input variables to add</h3>
    <div className="scroll"><table className="stack"><thead><tr><th>Name</th><th>Default</th></tr></thead><tbody>
      {c.variables.input.map((v) => <tr key={v.name}><td data-l="Name"><code>{v.name}</code></td><td data-l="Default">{v.default || 'empty'}</td></tr>)}
    </tbody></table></div>
    <h3 style={{ marginTop: 18 }}>Hooks</h3>
    <p className="small muted">Optional. The call button sends these values itself, and results are read from Sarvam every minute. A campaign needs the on-start hook (with a public address) to get the medicines due and your latest message. You can leave out the on-end hook.</p>
    <div className="facts"><Fact label="On start"><code>POST {c.hooks.on_start.url}</code></Fact><Fact label="On end"><code>POST {c.hooks.on_end.url}</code></Fact><Fact label="Transfer">to {c.tools[0].to} on a red flag</Fact></div>
    <CopyBlock title="What the on-start hook returns for the next morning call" text={JSON.stringify(onStartVariables(state, 'morning'), null, 2)} />
    <CopyBlock title="Full agent config (JSON)" text={JSON.stringify(c, null, 2)} />  </>;
}
