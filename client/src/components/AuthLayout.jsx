// Two-panel layout for the log-in and invitation pages: a brand panel on the
// left, the form on the right. On narrow screens the brand panel becomes a bar.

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

export default function AuthLayout({ title, subtitle, children, below }) {
  return (
    <div className="auth-shell">
      <aside className="auth-brand-panel">
        <div className="auth-mark"><BrandIcon size={26} /> Legal Workspace</div>
        <div className="auth-hero">
          <span className="auth-rule" />
          <p className="auth-hero-text">Legal<br />workspace</p>
          <p className="auth-tagline">Cases, files, drafts and reviews for your firm, in one place.</p>
        </div>
        <div className="auth-folders" aria-hidden="true">
          {[0, 1, 2, 3].map((i) => <span key={i} style={{ '--i': i }} />)}
        </div>
      </aside>
      <main className="auth-main">
        <div className="auth-form">
          <div className="auth-icon"><BrandIcon size={36} /></div>
          <h1 className="auth-title">{title}</h1>
          {subtitle && <p className="auth-sub">{subtitle}</p>}
          {children}
        </div>
        {below && <div className="auth-below">{below}</div>}
      </main>
    </div>
  );
}
