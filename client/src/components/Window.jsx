// A small window over the page, and the form inside it. Used by the case's tabs.
import { useEffect, useId, useRef, useState } from 'react';

// A form that shows its own error and stays open when saving fails.
// danger: the action takes something away, so its button is red.
export function Form({ submit, busyText = 'Please wait…', back = 'Cancel', ready = true, focusBack = false, danger = false, onBack, onSubmit, children }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <form
      onChange={() => error && setError('')}
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError('');
        try {
          await onSubmit();
        } catch (err) {
          setError(err.message);
          setBusy(false);
        }
      }}
    >
      {children}
      {error && <div className="banner bad" role="alert">{error}</div>}
      <div className="pop-actions">
        <button type="button" className="btn" autoFocus={focusBack} disabled={busy} onClick={onBack}>{back}</button>
        <button className={danger ? 'btn primary danger' : 'btn primary'} disabled={busy || !ready}>{busy ? busyText : submit}</button>
      </div>
    </form>
  );
}

// The browser's own dialog: it keeps the keyboard inside and closes on Escape.
// keepOpen: only its button closes it, because the code on it is shown once.
export function Window({ title, onClose, keepOpen = false, wide = false, children }) {
  const ref = useRef(null);
  const titleId = useId();
  useEffect(() => {
    const el = ref.current;
    const opener = document.activeElement;
    el.showModal();
    return () => { el.close(); opener?.focus?.(); };
  }, []);
  return (
    <dialog
      ref={ref}
      className={wide ? 'pop-window wide' : 'pop-window'}
      aria-labelledby={titleId}
      onCancel={(e) => { e.preventDefault(); if (!keepOpen) onClose(); }}
      // Browsers close a dialog on a second Escape without asking.
      onClose={() => { if (ref.current && !ref.current.open) { if (keepOpen) ref.current.showModal(); else onClose(); } }}
    >
      <h2 id={titleId}>{title}</h2>
      {children}
    </dialog>
  );
}
