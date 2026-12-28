// Full-screen layout of the log-in and invitation pages: the form on the left, a
// picture of case folders on the right (see .auth-shell in styles.css).
import { useId, useState } from 'react';

export function BrandIcon({ size = 28 }) {
  return (
    <svg className="brand-icon" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 11 16 4l12 7" />
      <path d="M5 11h22" />
      <path d="M8 14v10M13 14v10M19 14v10M24 14v10" />
      <path d="M5 27h22" />
    </svg>
  );
}

// A password box with a button to show what was typed.
export function PasswordField({ label, ...input }) {
  const id = useId();
  const [shown, setShown] = useState(false);
  return (
    <div className="auth-field">
      <label htmlFor={id}>{label}</label>
      <span className="auth-password">
        <input id={id} type={shown ? 'text' : 'password'} {...input} />
        <button type="button" aria-label={shown ? 'Hide password' : 'Show password'} onClick={() => setShown(!shown)}>{shown ? 'Hide' : 'Show'}</button>
      </span>
    </div>
  );
}

export default function AuthLayout({ title, subtitle, children }) {
  return (
    <div className="auth-shell">
      <main className="auth-main">
        <div className="auth-mark"><BrandIcon size={36} /> Legal Workspace</div>
        <div className="auth-form">
          <h1>{title}</h1>
          {subtitle && <p className="auth-sub">{subtitle}</p>}
          {children}
        </div>
      </main>
      <div className="auth-picture" aria-hidden="true" />
    </div>
  );
}
