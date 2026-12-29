import { forwardRef, useImperativeHandle, useLayoutEffect, useRef } from 'react';
import { UpIcon } from '../components/AppChrome.jsx';
import { useAssistant } from './AssistantContext.jsx';

// Enter sends, Shift+Enter makes a new line. The field grows with the text.
export default forwardRef(function AssistantInput(_props, ref) {
  const { text, setText, ask, busy } = useAssistant();
  const field = useRef(null);
  useImperativeHandle(ref, () => field.current);
  useLayoutEffect(() => {
    const el = field.current;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight + 2, 120)}px`;
  }, [text]);
  const send = () => {
    if (busy || !text.trim()) return;
    ask({ message: text.trim() });
    setText('');
  };
  return (
    <form className="assistant-form" onSubmit={(e) => { e.preventDefault(); send(); }}>
      <textarea
        ref={field}
        rows={1}
        maxLength={1000}
        value={text}
        placeholder="Ask about your workspace..."
        aria-label="Your question"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          // While Hindi or another language is being composed, Enter ends the word.
          if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          send();
        }}
      />
      <button className="assistant-send" aria-label="Send" title="Send" disabled={busy || !text.trim()}><UpIcon /></button>
    </form>
  );
});
