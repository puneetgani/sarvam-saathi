import { useState } from 'react';
import { useApp } from '../store.jsx';
import { APIS, Action, Head } from '../ui.jsx';

export default function Settings() {
  const { server, live, hasKey, saveKey, sarvam, toast } = useApp();
  const [draft, setDraft] = useState('');
  const save = () => {
    if (!draft.trim()) throw new Error('Paste a key first.');
    saveKey(draft.trim());
    setDraft('');
    toast('Saved in this browser only.');
  };
  return <>
    <Head title="Sarvam APIs and settings">Every Sarvam product this app uses, and where.</Head>
    <section className="card" style={{ marginBottom: 20 }}><h2>Your Sarvam API key</h2>
      {server.backend ? <>
        <p>{server.keySource === 'env' ? 'The server already has a key from its .env file or environment. You can still paste one here to override it in this browser.' : 'Paste your key from indus.sarvam.ai. It stays in this browser and is sent only to the server you started on your computer.'}</p>
        <div className="row">
          <input type="password" autoComplete="off" aria-label="Sarvam API key" style={{ maxWidth: 420 }} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={hasKey ? 'Saved in this browser' : 'Paste your key'} />
          <Action onClick={save}>Save in this browser</Action>
          {hasKey && <Action kind="ghost" onClick={() => { saveKey(''); toast('Removed.'); }}>Remove</Action>}
          <Action kind="alt" busy="Checking…" onClick={async () => { await sarvam('/api/check-key', {}); toast('Your key works.'); }}>Check it works</Action>
        </div>
        <p className="small muted" style={{ marginTop: 6 }}>Checking makes one tiny Sarvam 105B call, which uses a few tokens of credit. Real calls report through the hooks, which can only use a key set in the server's .env file.</p>
      </> : <p>The app is running on sample data and can't reach Sarvam. Start the backend on your computer to add your key.</p>}
      <p className="small">Status: <b>{live ? 'Connected to Sarvam' : server.backend ? 'Server running, no key yet' : 'Sample mode'}</b></p>
    </section>
    <div className="scroll"><table className="stack"><thead><tr><th>Sarvam API</th><th>Model or endpoint</th><th>Used for</th></tr></thead><tbody>
      {APIS.map((a) => <tr key={a.id}><td data-l="API"><b>{a.name}</b></td><td data-l="Model"><code>{a.model}</code></td><td data-l="Used for">{a.where}</td></tr>)}
    </tbody></table></div>
  </>;
}
