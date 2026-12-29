import { useEffect, useLayoutEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { AssistantIcon, CloseIcon, MinusIcon, PlusIcon } from '../components/AppChrome.jsx';
import { useAssistant } from './AssistantContext.jsx';
import AssistantInput from './AssistantInput.jsx';
import AssistantMessage from './AssistantMessage.jsx';

const run = (label, tool, args = {}) => ({ label, action: { tool, args } });
const START = [
  run('Find a document', 'replyWithNotice', { notice: 'ask_document' }),
  run('Find a case', 'replyWithNotice', { notice: 'ask_case' }),
  run('Show my recent documents', 'getRecentDocuments'),
  run('View pending reviews', 'getPendingReviews'),
  run('Explore workspace features', 'getFeatureGuide', { topic: 'overview' }),
];
// One more question that fits the open page.
function forPage(page) {
  if (page.documentId) return [run('Who changed this document last?', 'getDocumentDetails', { document: 'current' })];
  if (page.matterId) return [run('Who has access to this case?', 'getCaseMembers', { case: 'current' })];
  return [];
}

export default function AssistantWindow({ onHide }) {
  const { user } = useAuth();
  const { messages, busy, ask, reset, page } = useAssistant();
  const info = useQuery({ queryKey: ['assistant-info'], queryFn: () => api.get('/assistant/info'), staleTime: Infinity });
  const input = useRef(null);
  const list = useRef(null);
  useEffect(() => { input.current?.focus(); }, []);

  // Show the end of the chat, but never scroll past the last question: a long
  // answer is read from its first line.
  useLayoutEffect(() => {
    const el = list.current;
    const asked = [...el.querySelectorAll('.assistant-msg.user')].at(-1);
    el.scrollTop = asked ? Math.min(asked.offsetTop - 12, el.scrollHeight) : 0;
  }, [messages, busy]);

  return (
    <section className="assistant-window" role="dialog" aria-label="Workspace Assistant" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onHide(); } }}>
      <header className="assistant-head">
        <AssistantIcon size={20} />
        <h2>Workspace Assistant</h2>
        <button type="button" className="assistant-tool" title="New conversation" aria-label="New conversation" onClick={() => { reset(); input.current?.focus(); }}><PlusIcon /></button>
        <button type="button" className="assistant-tool" title="Minimise" aria-label="Minimise" onClick={onHide}><MinusIcon /></button>
        <button type="button" className="assistant-tool" title="Close" aria-label="Close" onClick={onHide}><CloseIcon /></button>
      </header>
      <div className="assistant-list" ref={list} role="log" aria-label="Conversation" tabIndex={0}>
        {!messages.length && (
          <div className="assistant-welcome">
            <h3>Hi, {user.name.split(' ')[0]}!</h3>
            <p>How can I help you today?</p>
            <ul className="plain">
              {[...START, ...forPage(page)].map((q) => <li key={q.label}><button type="button" className="assistant-start" onClick={() => { ask(q); input.current?.focus(); }}>{q.label}</button></li>)}
            </ul>
          </div>
        )}
        {messages.map((m, i) => <AssistantMessage key={m.id} m={m} latest={i === messages.length - 1} />)}
        {busy && <div className="assistant-msg bot typing" role="status" aria-label="The assistant is looking"><i /><i /><i /></div>}
      </div>
      <AssistantInput ref={input} />
      <p className="assistant-note">Finds and explains, never changes anything.{info.data?.ai && ` Questions are read by ${info.data.ai}.`}</p>
    </section>
  );
}
