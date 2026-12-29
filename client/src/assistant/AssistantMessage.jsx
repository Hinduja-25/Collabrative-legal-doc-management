import { useAssistant } from './AssistantContext.jsx';
import AssistantResults from './AssistantResults.jsx';

// One message. Everything is shown as plain text, never as HTML.
export default function AssistantMessage({ m, latest }) {
  const { ask, goTo, busy } = useAssistant();
  if (m.role === 'user') return <div className="assistant-msg user"><span className="sr-only">You: </span>{m.text}</div>;
  if (m.failed) {
    return (
      <div className="assistant-msg bot failed" role="alert">
        <p>{m.message}</p>
        {latest && <button type="button" className="btn small" disabled={busy} onClick={() => ask(m.failed, m.id)}>Try again</button>}
      </div>
    );
  }
  const r = m.reply;
  const press = (a) => (a.go ? goTo(a.go) : ask({ label: a.label, action: a.run }));
  return (
    <div className="assistant-msg bot">
      <span className="sr-only">Assistant: </span>
      {r.title && <h3>{r.title}</h3>}
      <p>{r.message}</p>
      {r.steps?.length > 0 && <ol>{r.steps.map((s) => <li key={s}>{s}</li>)}</ol>}
      {r.note && <p className="assistant-warn">{r.note}</p>}
      {r.results.length > 0 && <AssistantResults reply={r} />}
      {(r.actions.length > 0 || r.more) && (
        <div className="assistant-actions">
          {r.more && latest && <button type="button" className="btn small" disabled={busy} onClick={() => ask({ label: 'Show more', action: { tool: r.query.tool, args: { ...r.query.args, page: (r.query.args.page || 1) + 1 } } })}>Show more</button>}
          {r.actions.map((a) => <button key={a.label} type="button" className="btn small" disabled={busy && !a.go} onClick={() => press(a)}>{a.label}</button>)}
        </div>
      )}
    </div>
  );
}
