import { STEPS, botName, formatDate, langName, nextCall, parentCall, whenText } from '../lib/state.js';
import { useApp } from '../store.jsx';
import { Action, Tag, Wave } from '../ui.jsx';

export default function Home() {
  const { state: s, callParent, startFresh } = useApp();
  const last = s.calls[0];
  const unread = s.alerts.filter((a) => !a.read);
  const critical = unread.find((a) => a.level === 'critical');
  const top = critical || ['warning', 'nudge', 'info'].map((l) => unread.find((a) => a.level === l)).find(Boolean);
  const requests = s.requests.filter((r) => r.status === 'new');
  const completed = s.calls.filter((c) => c.status === 'completed');
  const adherence = completed.length ? Math.round((100 * completed.filter((c) => c.medsTaken === 'all').length) / completed.length) : null;
  const who = parentCall(s);
  return <>
    {s.sample && <div className="note">You're looking at sample data for a fictional parent. <Action kind="ghost compact" onClick={startFresh}>Start fresh</Action></div>}
    <section className="hero">
      <div>
        <p className="small" style={{ margin: 0 }}>{botName(s)}'s next check-in with {who}</p>
        <h1>{whenText(nextCall(s.schedule))}</h1>
        <p>{botName(s)} handles the check-up in {langName(s.language.code)}, so your call can be a conversation.</p>
        <div className="row"><Action busy="Calling…" onClick={callParent}>Ask {botName(s)} to call {who} now</Action><a className="btn alt" href="#messages">Send {who} a message</a></div>
      </div>
      <div className="phone">
        <div className="row between"><b>{s.parent.callName && s.parent.name ? `${s.parent.callName} (${s.parent.name})` : s.parent.name || s.parent.callName || 'Your parent'}</b><Tag kind={critical ? 'critical' : 'good'}>{critical ? 'Needs you' : 'All calm'}</Tag></div>
        <Wave bars={34} />
        <p style={{ margin: '6px 0 0' }}>{last ? last.summary : `No news yet. How ${who} is doing will show here after the first check-in.`}</p>
        {last && <p className="small muted" style={{ margin: '6px 0 0' }}>{formatDate(last.at)}</p>}
      </div>
    </section>
    <div className="grid">
      <a className="card" href="#alerts"><span className="muted">Alerts to read</span><div className="big" style={{ color: unread.length ? 'var(--red)' : 'var(--ok)' }}>{unread.length}</div>{top?.title}</a>
      <a className="card" href="#alerts"><span className="muted">Things {who} asked for</span><div className="big">{requests.length}</div>{requests.map((r) => r.item).slice(0, 2).join(', ')}</a>
      <div className="card"><span className="muted">Calls with every dose taken</span><div className="big">{adherence == null ? '–' : `${adherence}%`}</div><div className="bar"><i style={{ width: `${adherence || 0}%` }} /></div></div>
      <div className="card"><span className="muted">Setup</span><div className="big">{STEPS.filter((x) => x.done(s)).length}/{STEPS.length}</div><a href="#setup">Open setup</a></div>
    </div>
  </>;
}
