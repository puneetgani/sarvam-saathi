import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { buildAgentConfig } from './lib/agent.js';
import { api, readKey, writeKey } from './lib/api.js';
import { browserSpeak, play } from './lib/audio.js';
import { blank, botName, hydrate, mergeUpdates, parentCall, setPath, usesClone, withSamples } from './lib/state.js';

const LS = 'pva-state-v1';
const POLL_MS = 15000;
const AppContext = createContext(null);
export const useApp = () => useContext(AppContext);

function saveLocal(s) {
  const dropAudio = (k, v) => (k === 'audio' || (k === 'sample' && typeof v === 'string') ? undefined : v);
  try { localStorage.setItem(LS, JSON.stringify(s)); }
  catch { try { localStorage.setItem(LS, JSON.stringify(s, dropAudio)); } catch { /* storage is off or full */ } }
}
function readLocal() {
  try { const s = JSON.parse(localStorage.getItem(LS)); return s?.purpose ? s : null; } catch { return null; }
}

export function AppProvider({ children }) {
  const [state, setState] = useState(null);
  const [server, setServer] = useState({ backend: false, sarvamKey: false });
  const [hasKey, setHasKey] = useState(() => !!readKey());
  const [toastText, setToastText] = useState('');
  const [bootError, setBootError] = useState('');
  const stateRef = useRef(null), backendRef = useRef(false);
  const dirty = useRef(false), saveTimer = useRef(), saving = useRef(Promise.resolve()), epoch = useRef(0), toastTimer = useRef();

  const toast = useCallback((text) => {
    setToastText(text);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastText(''), 4500);
  }, []);

  const show = useCallback((next) => { stateRef.current = next; setState(next); }, []);

  // Saves run one after another so an older copy never lands last.
  const flush = useCallback((replace = false) => {
    clearTimeout(saveTimer.current);
    if (!dirty.current && !replace) return saving.current;
    dirty.current = false;
    const copy = stateRef.current;
    saveLocal(copy);
    if (!backendRef.current) return saving.current;
    saving.current = saving.current.then(() => api(`/api/state${replace ? '?replace=true' : ''}`, copy, 'PUT')).catch((e) => {
      dirty.current = true;
      toast(`Your changes are not saved on the server yet: ${e.message}`);
    });
    return saving.current;
  }, [toast]);

  const update = useCallback((fn) => {
    show(fn(stateRef.current));
    dirty.current = true;
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(flush, 500);
  }, [flush, show]);

  const set = useCallback((path, value) => update((s) => setPath(s, path, value)), [update]);

  const pull = useCallback(async () => {
    const started = epoch.current;
    const remote = await api('/api/updates');
    if (started !== epoch.current) return; // "Start fresh" happened meanwhile
    const next = mergeUpdates(stateRef.current, remote);
    if (next !== stateRef.current) { show(next); saveLocal(next); }
  }, [show]);

  useEffect(() => {
    (async () => {
      let saved = null;
      let status = null;
      try { status = await api('/api/status'); } catch { /* sample mode */ }
      if (status) {
        // If the saved data can't be read, stop: saving now could overwrite it.
        try { saved = await api('/api/state'); } catch (e) { setBootError(e.message); return; }
        setServer(status);
        backendRef.current = true;
      }
      const onServer = !!saved?.purpose;
      if (!onServer) {
        const hookCalls = saved;
        saved = readLocal();
        if (saved && hookCalls) saved = mergeUpdates(hydrate(saved), hookCalls);
      }
      show(saved ? hydrate(saved) : withSamples());
      if (status && !onServer) { dirty.current = true; flush(); }
    })();
  }, [flush, show]);

  useEffect(() => {
    const poll = setInterval(() => {
      if (!backendRef.current || !stateRef.current) return;
      if (dirty.current) flush();
      pull().catch(() => {});
    }, POLL_MS);
    const leave = () => flush();
    addEventListener('pagehide', leave);
    return () => { clearInterval(poll); removeEventListener('pagehide', leave); };
  }, [flush, pull]);

  const live = server.backend && (server.sarvamKey || hasKey);

  const value = useMemo(() => {
    const config = state && buildAgentConfig(state, { baseUrl: server.publicUrl });
    const requireLive = () => {
      if (!live) throw new Error(server.backend ? 'Add your Sarvam key under Sarvam APIs to use this.' : 'Sample mode has no server. Start the backend and add your key to use Sarvam.');
    };
    return {
      state, config, server, live, hasKey, toast, update, set, requireLive,
      getState: () => stateRef.current,
      sarvam: (path, body) => { requireLive(); return api(path, body); },

      async speak(text, { clone } = {}) {
        const { language, voiceClone } = stateRef.current;
        if (!live) {
          browserSpeak(text, language.code, language.pace);
          toast("Playing your browser's voice as a stand-in. Bulbul plays once your Sarvam key is added.");
          return;
        }
        const useClone = clone ?? usesClone(stateRef.current);
        const r = await api('/api/tts', { text, language: language.code, pace: language.pace, speaker: language.speaker, voiceId: useClone ? voiceClone.voiceId : undefined });
        if (!r.audio) throw new Error('Sarvam returned no audio.');
        await play('data:audio/wav;base64,' + r.audio);
      },

      // Sarvam rings the parent's real phone. The result arrives through pull().
      async callParent() {
        if (!server.backend) throw new Error('Real calls need the server. Start the backend first.');
        if (server.calling?.missing.length) {
          location.hash = '#agent';
          throw new Error('Real calls are not set up yet. The steps are on this page.');
        }
        const { parent } = stateRef.current;
        const who = parentCall(stateRef.current);
        if (!parent.phone) throw new Error("Add your parent's phone number in Setup first.");
        if (!window.confirm(`Ask ${botName(stateRef.current)} to call ${who} now on ${parent.phone}? This is a real phone call and uses Sarvam credits.`)) return;
        await flush();
        if (dirty.current) throw new Error('Your latest changes are not saved on the server yet, so no call was placed.');
        await api('/api/call', {});
        toast(`Sarvam is calling ${who}. The summary shows up here a few minutes after the call ends.`);
      },

      async startFresh() {
        epoch.current++;
        show(blank());
        dirty.current = true;
        await flush(true);
        epoch.current++;
        location.hash = '#setup';
      },

      saveKey(key) {
        try { writeKey(key); } catch { throw new Error('This browser would not save it.'); }
        setHasKey(!!key);
        api('/api/status').then(setServer, () => {});
      },
    };
  }, [state, server, live, hasKey, toast, update, set, flush, show]);

  return (
    <AppContext.Provider value={value}>
      {state ? children : <main>{bootError ? <div className="alert critical"><h3>Your saved data could not be loaded</h3><p>{bootError} Nothing has been changed. Check data/store.json and the server log, then reload.</p></div> : <p className="loading">Loading the app…</p>}</main>}
      <div id="toast" role="status" className={toastText ? 'show' : ''}>{toastText}</div>
    </AppContext.Provider>
  );
}
