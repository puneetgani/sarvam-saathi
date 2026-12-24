import { formatDate, parentCall } from '../lib/state.js';
import { useApp } from '../store.jsx';
import { Action, Empty, Head, Tag } from '../ui.jsx';

const LEVELS = { critical: 'Urgent', warning: 'Needs a look', nudge: 'Call them', info: 'For your information' };
const STATUS = { new: ['New', 'warning'], approved: ["You'll handle it", 'info'], done: ['Sorted', 'good'], dismissed: ['Not needed', 'info'] };
const CHOICES = [['approved', "I'll get it"], ['done', 'Sorted'], ['dismissed', 'Not needed']];

export default function Alerts() {
  const { state: s, update } = useApp();
  const patch = (list, id, change) => update((x) => ({ ...x, [list]: x[list].map((y) => (y.id === id ? { ...y, ...change } : y)) }));
  return <>
    <Head title="Alerts and requests">When {parentCall(s)} needs you, when {parentCall(s)} would love to hear from you, and small things you can do from far away.</Head>
    <div className="two">
      <section><h2>Alerts</h2>
        {s.alerts.length ? s.alerts.map((a) => (
          <div key={a.id} className={`alert ${a.level} ${a.read ? 'read' : ''}`}>
            <div className="row between"><Tag kind={a.level}>{LEVELS[a.level] || a.level}</Tag><span className="small muted">{formatDate(a.at)}</span></div>
            <h3 style={{ marginTop: 6 }}>{a.title}</h3><p style={{ margin: '0 0 8px' }}>{a.detail}</p>
            <div className="row">
              {['critical', 'nudge'].includes(a.level) && s.parent.phone && <a href={`tel:${s.parent.phone.replace(/[^+\d]/g, '')}`}>Call {parentCall(s)}: {s.parent.phone}</a>}
              {!a.read && <Action kind="ghost" onClick={() => patch('alerts', a.id, { read: true })}>Mark as read</Action>}
            </div>
          </div>
        )) : <Empty>No alerts.</Empty>}
      </section>
      <section><h2>Things {parentCall(s)} asked for</h2><p className="small muted">The agent only writes these down. Nothing is ordered from this app.</p>
        {s.requests.length ? s.requests.map((r) => {
          const [label, kind] = STATUS[r.status] || [r.status, 'info'];
          return <div key={r.id} className="card item">
            <div className="row between"><b>{r.item}</b><Tag kind={kind}>{label}</Tag></div>
            <p className="small muted" style={{ margin: '4px 0' }}>{r.kind} · asked {formatDate(r.at)}</p>
            <div className="row">{CHOICES.map(([status, text]) => <Action key={status} kind="ghost" disabled={r.status === status} onClick={() => patch('requests', r.id, { status })}>{text}</Action>)}</div>
          </div>;
        }) : <Empty>No requests yet.</Empty>}
      </section>
    </div>
  </>;
}
