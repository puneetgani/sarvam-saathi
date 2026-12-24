import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AppProvider, useApp } from './store.jsx';
import Agent from './views/Agent.jsx';
import Alerts from './views/Alerts.jsx';
import Calls from './views/Calls.jsx';
import Home from './views/Home.jsx';
import Messages from './views/Messages.jsx';
import Settings from './views/Settings.jsx';
import Setup from './views/Setup.jsx';
import './styles.css';

const VIEWS = {
  home: ['Home', Home], setup: ['Setup', Setup], calls: ['News from home', Calls], alerts: ['Alerts and requests', Alerts],
  messages: ['Messages', Messages], agent: ['Voice agent', Agent], sarvam: ['Sarvam APIs', Settings],
};
const currentRoute = () => { const r = location.hash.slice(1); return Object.hasOwn(VIEWS, r) ? r : 'home'; };

function useRoute() {
  const [route, setRoute] = useState(currentRoute);
  useEffect(() => {
    const change = () => { setRoute(currentRoute()); scrollTo(0, 0); };
    addEventListener('hashchange', change);
    return () => removeEventListener('hashchange', change);
  }, []);
  return route;
}

function Shell() {
  const { state, live, server } = useApp();
  const route = useRoute();
  const View = VIEWS[route][1];
  const unread = state.alerts.filter((a) => !a.read).length;
  return (
    <div className="shell">
      <aside className="side">
        <a className="brand" href="#home">
          <svg viewBox="0 0 40 40" width="36" height="36" aria-hidden="true"><circle cx="20" cy="20" r="19" fill="var(--marigold)" /><path d="M13 12c2-1 3 0 4 3l1 3c0 1 0 2-1 3l-1 1c1 3 3 5 6 6l1-1c1-1 2-1 3-1l3 1c3 1 4 2 3 4-1 3-4 4-7 3-8-2-13-7-15-15-1-3 1-6 3-7z" fill="var(--maroon)" /></svg>
          <span>Saathi<small>Stay close to family, however far</small></span>
        </a>
        <nav>{Object.entries(VIEWS).map(([k, [label]]) => (
          <a key={k} href={`#${k}`} className={k === route ? 'on' : ''} aria-current={k === route ? 'page' : undefined}>{label}{k === 'alerts' && unread > 0 && <span className="badge" aria-label={`${unread} unread`}>{unread}</span>}</a>
        ))}</nav>
        <p className="mode">{live ? 'Connected to Sarvam with your key.' : server.backend ? 'Server running. Add your Sarvam key under Sarvam APIs.' : 'Sample mode: no server, so nothing reaches Sarvam.'}</p>
      </aside>
      <main><View /></main>
    </div>
  );
}

createRoot(document.getElementById('root')).render(<AppProvider><Shell /></AppProvider>);
