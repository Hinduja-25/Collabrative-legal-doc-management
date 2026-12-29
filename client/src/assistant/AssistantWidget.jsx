// The round button at the bottom right of every page after log-in, and its window.
import { useRef } from 'react';
import { AssistantIcon } from '../components/AppChrome.jsx';
import { AssistantProvider, useAssistant } from './AssistantContext.jsx';
import AssistantWindow from './AssistantWindow.jsx';

// hidden: on the front page and the invitation page; the conversation is kept.
export default function AssistantWidget({ hidden }) {
  return <AssistantProvider>{!hidden && <Widget />}</AssistantProvider>;
}

function Widget() {
  const { open, show, unread } = useAssistant();
  const button = useRef(null);
  const hide = () => { show(false); button.current?.focus(); };
  return (
    <div className="assistant">
      {open && <AssistantWindow onHide={hide} />}
      <button ref={button} type="button" className="assistant-button" aria-label={unread ? 'Workspace Assistant, new answer' : 'Workspace Assistant'} aria-expanded={open} onClick={() => (open ? hide() : show(true))}>
        <AssistantIcon size={24} />
        {unread && <span className="assistant-dot" />}
        <span className="assistant-tip" aria-hidden="true">Workspace Assistant</span>
      </button>
    </div>
  );
}
