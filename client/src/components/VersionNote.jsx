// The optional note of a saved version, and the message shown after saving one.
import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.js';
import { Form, Window } from './Window.jsx';

// A note can be added once, to a saved version that has none.
export function NoteWindow({ documentId, revisionId, onClose }) {
  const qc = useQueryClient();
  const [note, setNote] = useState('');
  return (
    <Window title="Add a note to this version" onClose={onClose}>
      <Form
        submit="Save note"
        ready={!!note.trim()}
        onBack={onClose}
        onSubmit={async () => {
          await api.patch(`/revisions/${revisionId}/note`, { note: note.trim() });
          await qc.invalidateQueries({ queryKey: ['history', documentId] });
          onClose();
        }}
      >
        <p>The note is the name of this version in the History. It cannot be changed later.</p>
        <label className="pop-field">What did you change?<input autoFocus value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Raised the liability cap" /></label>
      </Form>
    </Window>
  );
}

// Goes away by itself, but not while someone is pointing at it or using it.
export function SavedMessage({ unchanged, onAddNote, onClose }) {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (held) return undefined;
    const t = setTimeout(onClose, 8000);
    return () => clearTimeout(t);
  }, [held, onClose]);
  return (
    <div className="saved-message" onMouseEnter={() => setHeld(true)} onMouseLeave={() => setHeld(false)} onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}>
      <span>{unchanged ? 'Nothing new to save. This text is already saved as a version.' : <><span aria-hidden="true">✓</span> Version saved.</>}</span>
      {!unchanged && <button type="button" className="btn small" onClick={onAddNote}>Add a note</button>}
      <button type="button" className="link small" onClick={onClose}>Dismiss</button>
    </div>
  );
}
