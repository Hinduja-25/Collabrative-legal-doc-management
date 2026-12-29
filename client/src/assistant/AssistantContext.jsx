// The conversation, kept only in the memory of this tab. App.jsx makes one per
// person (key = user id), so logging out or changing person drops everything.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api } from '../lib/api.js';
import { getSocket } from '../lib/socket.js';
import { pageContext, refOf, routeFor, targetOf } from './assistantNavigation.js';

const AssistantContext = createContext(null);
export const useAssistant = () => useContext(AssistantContext);

const EMPTY = { messages: [], lastResults: [], lastQuery: null, selected: [] };
const HISTORY = 16;
let nextId = 1;

export function AssistantProvider({ children }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [chat, setChat] = useState(EMPTY);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [unread, setUnread] = useState(false);
  const [text, setText] = useState(''); // what is being typed, kept when the window is closed
  const run = useRef(0); // a new conversation makes older answers void
  // The newest values, for answers that arrive later.
  const now = useRef({});
  now.current = { chat, location, open, busy };

  const update = useCallback((fn) => setChat((c) => fn(c)), []);
  const remember = useCallback((ref) => ref && update((c) => ({ ...c, selected: [ref, ...c.selected.filter((r) => r.id !== ref.id)].slice(0, 2) })), [update]);

  const goTo = useCallback((target) => {
    const route = routeFor(target, pageContext(now.current.location));
    if (!route) return;
    remember(refOf(target));
    navigate(route.to, { state: route.state });
    // The window lies over the side panel of a document, and on a phone over the whole page.
    if (route.state?.show || window.matchMedia('(max-width: 640px)').matches) setOpen(false);
  }, [navigate, remember]);

  const ask = useCallback(async (request, retryOf = null) => {
    if (now.current.busy) return;
    now.current.busy = true;
    setBusy(true);
    const mine = run.current;
    const { chat: c } = now.current;
    const before = c.messages.filter((m) => m.id !== retryOf && !m.failed);
    const history = before.map((m) => (m.role === 'user' ? { role: 'user', text: m.text } : { role: 'assistant', type: m.reply.type, count: m.reply.results.length })).slice(-HISTORY);
    if (retryOf && history.at(-1)?.role === 'user') history.pop(); // the question that is asked again
    update((x) => ({ ...x, messages: retryOf ? x.messages.filter((m) => m.id !== retryOf) : [...x.messages, { id: nextId++, role: 'user', text: request.label || request.message }] }));
    try {
      const reply = await api.post('/assistant/chat', {
        message: request.message, action: request.action, context: pageContext(now.current.location), history,
        lastResults: c.lastResults.slice(0, 100), lastQuery: c.lastQuery, selected: c.selected, tzOffset: new Date().getTimezoneOffset(),
      });
      if (mine !== run.current) return;
      const refs = reply.results.map((r) => refOf(targetOf(r)));
      update((x) => ({
        ...x,
        messages: [...x.messages, { id: nextId++, role: 'assistant', reply }],
        lastResults: refs.length ? (reply.offset ? [...x.lastResults, ...refs] : refs) : x.lastResults,
        lastQuery: reply.query || x.lastQuery,
      }));
      if (refs.length === 1 && !reply.offset) remember(refs[0]);
      if (reply.navigate) goTo(reply.navigate);
      if (!now.current.open) setUnread(true);
    } catch (e) {
      if (mine !== run.current) return;
      const message = e.status ? e.message : 'The assistant could not be reached. Check your connection.';
      update((x) => ({ ...x, messages: [...x.messages, { id: nextId++, role: 'assistant', failed: request, message }] }));
    } finally {
      if (mine === run.current) { now.current.busy = false; setBusy(false); }
    }
  }, [goTo, remember, update]);

  const reset = useCallback((note = null) => {
    run.current += 1;
    now.current.busy = false;
    setBusy(false);
    setText('');
    setChat(note ? { ...EMPTY, messages: [{ id: nextId++, role: 'assistant', reply: { type: 'text', message: note, results: [], actions: [] } }] } : EMPTY);
  }, []);

  useEffect(() => () => { run.current += 1; }, []); // logged out: an answer on its way is dropped
  // Results of a case this person was removed from must not stay on the screen.
  useEffect(() => {
    const s = getSocket();
    const onChange = (m) => { if (m.type === 'removed' && now.current.chat.messages.length) reset('Your access to a case was removed, so I started a new conversation.'); };
    s.on('access:changed', onChange);
    return () => s.off('access:changed', onChange);
  }, [reset]);

  const value = useMemo(() => ({
    messages: chat.messages, open, busy, text, setText, ask, goTo, reset, unread, page: pageContext(location),
    show: (v) => { setOpen(v); if (v) setUnread(false); },
  }), [chat.messages, open, busy, text, ask, goTo, reset, unread, location]);
  return <AssistantContext.Provider value={value}>{children}</AssistantContext.Provider>;
}
