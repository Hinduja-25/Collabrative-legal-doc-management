// The one way to decide a wording, for edit conflicts in a draft and for the
// decisions of a review: pick a wording (or write a new one), then confirm it.
// Nothing is decided by the first click.
import { useId, useState } from 'react';
import WordDiff from './WordDiff.jsx';

/**
 * before: the text both started from, or null.
 * options: [{ value, who, text (null = the clause goes), hint, confirm }]
 * own: text to start a new wording with; null = writing one is not offered.
 * onConfirm(value, text, reason): resolves to false when it did not work.
 */
export default function WordingChoice({ before, options, own = null, canDecide, onConfirm, onCancel }) {
  const name = useId();
  const [picked, setPicked] = useState(null);
  const [text, setText] = useState(own ?? '');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const option = options.find((o) => o.value === picked);
  const deletes = option?.text === null;
  const ready = picked === 'custom' ? !!text.trim() : !!option;
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    if ((await onConfirm(picked, picked === 'custom' ? text : undefined, reason.trim() || undefined)) === false) setBusy(false);
  };
  const radio = (value) => canDecide && <input type="radio" name={name} checked={picked === value} disabled={busy} onChange={() => setPicked(value)} />;
  const Box = canDecide ? 'label' : 'div';
  return (
    <form className="choice" onSubmit={submit}>
      {before !== null && <p className="choice-before"><span>Before</span>{before}</p>}
      <fieldset className="choice-options">
        <legend className="sr-only">Which wording should be used?</legend>
        {options.map((o) => (
          <Box key={o.value} className="choice-option">
            <span className="choice-who">{radio(o.value)}<strong>{o.who}</strong>{o.hint && <span className="muted">{o.hint}</span>}</span>
            <span className="choice-text">{o.text === null ? <em>The clause is deleted</em> : before !== null ? <WordDiff a={before} b={o.text} newOnly /> : o.text}</span>
          </Box>
        ))}
        {canDecide && own !== null && (
          <div className="choice-option choice-own">
            <label className="choice-who">{radio('custom')}<strong>Write new wording</strong></label>
            {picked === 'custom' && <textarea rows={3} autoFocus value={text} disabled={busy} onChange={(e) => setText(e.target.value)} aria-label="New wording" />}
          </div>
        )}
      </fieldset>
      {canDecide && (
        <div className="choice-end">
          <label>Reason (optional)<input value={reason} maxLength={500} disabled={busy} onChange={(e) => setReason(e.target.value)} placeholder="Kept with the decision" /></label>
          {onCancel && <button type="button" className="btn" disabled={busy} onClick={onCancel}>Cancel</button>}
          <button className={`btn primary${deletes ? ' danger' : ''}`} disabled={busy || !ready}>{busy ? 'Please wait…' : option?.confirm || (deletes ? 'Delete the clause' : 'Use this wording')}</button>
        </div>
      )}
    </form>
  );
}
