// Full-screen layout of the log-in and invitation pages: the form on the left, a
// drawing of the Supreme Court of India on the right (see styles/auth.css).
import { useId, useState } from 'react';
import CourtDrawing from './CourtDrawing.jsx';

// A password box with a button to show what was typed.
export function PasswordField({ label, inputRef, ...input }) {
  const id = useId();
  const [shown, setShown] = useState(false);
  return (
    <div className="auth-field">
      <label htmlFor={id}>{label}</label>
      <span className="auth-password">
        <input id={id} ref={inputRef} type={shown ? 'text' : 'password'} {...input} />
        <button type="button" aria-label={shown ? 'Hide password' : 'Show password'} onClick={() => setShown(!shown)}>{shown ? 'Hide' : 'Show'}</button>
      </span>
    </div>
  );
}

export default function AuthLayout({ label = 'Private case workspace', title, subtitle, children }) {
  return (
    <div className="auth-shell ruled">
      <div className="auth-main">
        <div className="auth-form">
          <div className="eyebrow">{label}</div>
          <h1>{title}</h1>
          {subtitle && <p className="auth-sub">{subtitle}</p>}
          {children}
        </div>
      </div>
      <div className="auth-aside">
        <CourtDrawing />
        <p>Draft agreements together, beside their sources, with every version kept.</p>
      </div>
    </div>
  );
}
