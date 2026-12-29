// Edit conflicts on a branch: two people changed the same paragraph while one of
// them was offline. Both wordings are kept until a lawyer decides. A line above
// the draft says so; the decision is made in a window, so the draft stays readable.
import { useState } from 'react';
import { api } from '../lib/api.js';
import { blockText, fmtUntil } from '../lib/format.js';
import { Window } from './Window.jsx';
import WordingChoice from './WordingChoice.jsx';

const plain = (b) => (b ? blockText(b) || '(empty)' : null);
const count = (n) => `${n} edit conflict${n === 1 ? '' : 's'}`;
const why = (c) => {
  if (!c.current) return `${c.incomingUserName} changed a paragraph that someone else had deleted.`;
  if (!c.incoming) return `${c.incomingUserName} deleted a paragraph that someone else had changed.`;
  return `${c.incomingUserName} and someone else changed the same words.`;
};

export default function ConflictsPanel({ conflicts, canResolve, onResolved, onShow }) {
  const [open, setOpen] = useState(false);
  if (!conflicts.length) return null; // also closes the window after the last decision
  return (
    <div className="banner warn conflicts-line" role="region" aria-label="Edit conflicts">
      <p><strong>{count(conflicts.length)} on this draft.</strong> Nothing is lost: both wordings are kept until {canResolve ? 'you decide' : 'an editor or partner decides'}.</p>
      <button type="button" className="btn small" onClick={() => setOpen(true)}>{canResolve ? 'Decide' : 'See both wordings'}</button>
      {open && (
        <Window title={count(conflicts.length)} wide onClose={() => setOpen(false)}>
          {conflicts.map((c) => (
            <Conflict key={c.id} c={c} canResolve={canResolve} onResolved={onResolved} onShow={c.current && onShow ? () => { setOpen(false); onShow(c.blockId); } : null} />
          ))}
          <div className="pop-actions"><button type="button" className="btn" onClick={() => setOpen(false)}>{canResolve ? 'Decide later' : 'Close'}</button></div>
        </Window>
      )}
    </div>
  );
}

function Conflict({ c, canResolve, onResolved, onShow }) {
  const [error, setError] = useState(null);
  const current = plain(c.current);
  const incoming = plain(c.incoming);
  const resolve = async (choice, text, reason) => {
    setError(null);
    try {
      await api.post(`/conflicts/${c.id}/resolve`, { choice, text, reason });
      await onResolved();
      return true;
    } catch (e) {
      setError(e.message);
      onResolved(); // someone else may have decided it
      return false;
    }
  };
  return (
    <section className="conflict" data-testid="conflict">
      <p className="conflict-why">
        {why(c)} <span className="muted">{fmtUntil(c.createdAt)}</span>
        {onShow && <button type="button" className="link" onClick={onShow}>Show it in the draft</button>}
      </p>
      <WordingChoice
        before={plain(c.base)}
        canDecide={canResolve}
        own={current ?? incoming}
        onConfirm={resolve}
        options={[
          { value: 'keep_saved', who: 'In the draft', text: current, confirm: current === null ? 'Leave it deleted' : 'Keep this wording' },
          { value: 'use_incoming', who: c.incomingUserName, hint: 'not in the draft yet', text: incoming, confirm: incoming === null ? 'Delete the paragraph' : undefined },
        ]}
      />
      {error && <div className="banner bad" role="alert">{error}</div>}
    </section>
  );
}
