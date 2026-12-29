// The front page, for visitors who are not logged in. It describes only what the app
// really does, and its pictures are real screens of the app with the sample data.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import CourtDrawing from '../components/CourtDrawing.jsx';
import { BranchIcon, BriefcaseIcon, CheckIcon, DocIcon, FolderIcon, PeopleIcon } from '../components/AppChrome.jsx';
import { Window } from '../components/Window.jsx';
import { DEMO_VIDEO, playerFor } from '../lib/demoVideo.js';
import { useDismiss } from '../lib/useDismiss.js';
import caseWide from '../assets/landing/case-wide.webp';
import caseSmall from '../assets/landing/case-small.webp';
import draftWide from '../assets/landing/draft-wide.webp';
import draftSmall from '../assets/landing/draft-small.webp';
import reviewWide from '../assets/landing/review-wide.webp';
import reviewSmall from '../assets/landing/review-small.webp';
import versionsWide from '../assets/landing/versions-wide.webp';
import versionsSmall from '../assets/landing/versions-small.webp';

const SECTIONS = [['#features', 'Features'], ['#how-it-works', 'How it works'], ['#security', 'Security']];
const TEST_ACCOUNTS = '/login?demo'; // Log in, with the test accounts open
const PLAYER = playerFor(DEMO_VIDEO);

const SCREENS = [
  { name: 'Draft', wide: draftWide, small: draftSmall, text: 'Three people in one draft, with their comments beside it.', alt: 'An agreement open in the editor, with two comments in the side panel.' },
  { name: 'Review', wide: reviewWide, small: reviewSmall, text: 'A partner reads every changed word before approving.', alt: 'A review request at the approval step, listing the changed clauses.' },
  { name: 'Compare', wide: versionsWide, small: versionsSmall, text: 'Two versions compared, with removed and new words marked.', alt: 'The changes between the imported Word file and the draft now.' },
  { name: 'Case', wide: caseWide, small: caseSmall, text: 'The documents of a case, and the drafts of each one.', alt: 'The documents page of a case, showing three drafts of an agreement.' },
];

const PROBLEMS = [
  ['Documents scattered across emails', 'Centralised case repository'],
  ['Multiple confusing document copies', 'Version history and branching'],
  ['Manual coordination between lawyers', 'Real-time collaboration'],
  ['Feedback through WhatsApp and email', 'In-document comments and reviews'],
  ['Difficulty tracking modifications', 'Activity and audit history'],
];

const FEATURES = [
  [BriefcaseIcon, 'Case Management', 'Organise client cases.', 'Each case has its own team, files, documents and reviews.'],
  [FolderIcon, 'Document Repository', 'Maintain case-related files.', 'Keep Word and PDF files in folders, and search their text.'],
  [DocIcon, 'Real-time Collaboration', 'Draft documents together.', 'See changes as they are typed, and keep typing if the connection drops.'],
  [BranchIcon, 'Version Control', 'Compare, branch and merge revisions.', 'If two people change the same words, both wordings are kept until someone decides.'],
  [CheckIcon, 'Review & Approvals', 'Streamline partner reviews.', 'If a draft changes after approval, it needs a new approval.'],
  [PeopleIcon, 'Role-based Access', 'Manage team permissions.', 'Partner, editor or invited reviewer, chosen for each case.'],
];

const STEPS = [
  ['Open your workspace', 'Sign in, or join with an invitation code.'],
  ['Organise cases', 'Put the files of each case in folders.'],
  ['Invite colleagues', 'Choose what each person can do.'],
  ['Collaborate on drafts', 'Write and comment together.'],
  ['Review and finalise documents', 'A partner approves, then the changes are merged.'],
];

const PEOPLE = [
  ['Law firms', 'Keep every client’s case apart, with its own team.'],
  ['Independent advocates', 'Have files, drafts and versions in one place.'],
  ['Corporate legal teams', 'Follow an agreement from first draft to approval.'],
  ['Legal associates', 'Prepare changes in a separate draft before a partner sees them.'],
  ['External reviewers', 'Read and comment on one case, without editing it.'],
];

const SECURITY = [
  ['Verified access', 'You sign in to open anything, and the server checks your access every time. A link alone shows nothing to someone outside the case.'],
  ['Document permissions', 'A partner sets each person’s role and can change or remove it. The change applies at once, also to people who are working in the case.'],
  ['Audit history', 'Each case records who uploaded, commented, approved and merged, and when. Every version shows who wrote it, and an approval is tied to the exact versions the partner read.'],
  ['Stored files', 'Case files are encrypted where they are stored, and the original upload is never changed.'],
];

// Plays the demo video over the page. Nothing is loaded from the video site before the click.
function DemoButton({ className }) {
  const [open, setOpen] = useState(false);
  if (!PLAYER) return <Link className={className} to={TEST_ACCOUNTS}>Demo</Link>;
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>Demo</button>
      {open && createPortal(
        <Window title="Demo video" wide onClose={() => setOpen(false)}>
          <iframe className="demo-video" src={PLAYER} title="Demo of Legal Workspace" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
          <p className="demo-links"><a href={DEMO_VIDEO} target="_blank" rel="noreferrer">Video not playing? Open it in a new tab</a></p>
          <div className="pop-actions">
            <Link className="btn" to={TEST_ACCOUNTS}>Try it with a test account</Link>
            {/* The keyboard starts here, not inside the video, where Escape would not reach us. */}
            <button type="button" className="btn primary" ref={(el) => el?.setAttribute('autofocus', '')} onClick={() => setOpen(false)}>Close</button>
          </div>
        </Window>,
        document.body,
      )}
    </>
  );
}

// The right side of the top bar on this page.
export function LandingNav() {
  const ref = useRef(null);
  const [open, setOpen] = useState(false);
  useDismiss(ref, open, () => {
    setOpen(false);
    if (ref.current?.contains(document.activeElement)) ref.current.querySelector('.land-menu').focus();
  });
  return (
    <nav className="land-nav" aria-label="Main" ref={ref}>
      <button type="button" className="land-menu" aria-expanded={open} onClick={() => setOpen(!open)}>Menu</button>
      <div className={`land-nav-links${open ? ' open' : ''}`} onClick={() => setOpen(false)}>
        {SECTIONS.map(([to, name]) => <a key={to} href={to}>{name}</a>)}
        <Link to="/login">Sign in</Link>
      </div>
      <DemoButton className="btn land-nav-demo" />
    </nav>
  );
}

function Preview() {
  const [at, setAt] = useState(0);
  const s = SCREENS[at];
  return (
    <div className="land-preview">
      <div className="land-preview-bar">
        <div className="seg" role="group" aria-label="Screen to show">
          {SCREENS.map(({ name }, i) => (
            <button key={name} type="button" className={`seg-btn${i === at ? ' active' : ''}`} aria-pressed={i === at} onClick={() => setAt(i)}>{name}</button>
          ))}
        </div>
        <p aria-live="polite">{s.text}</p>
      </div>
      <picture>
        <source media="(max-width: 600px)" srcSet={s.small} width="860" height="1120" />
        <img src={s.wide} alt={s.alt} width="1920" height="1140" />
      </picture>
      <p className="land-caption">Real screens of the workspace, shown with sample data.</p>
    </div>
  );
}

const Ways = () => (
  <div className="land-ways">
    <DemoButton className="btn primary" />
    <Link className="btn" to="/login">Sign In <span aria-hidden="true">→</span></Link>
  </div>
);

export default function LandingPage() {
  useEffect(() => {
    // An address with a section in it (/#security) opens at that section.
    if (window.location.hash) document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
    // The next page starts at its top, also when this one was scrolled down.
    return () => window.scrollTo(0, 0);
  }, []);
  return (
    <div className="land">
      <section className="land-hero ruled">
        <div className="land-in">
          <h1>Your legal workspace. <span>All in one place.</span></h1>
          <div>
            <p>Manage cases, collaborate on legal documents, track revisions and review drafts in one connected workspace built for legal professionals.</p>
            <Ways />
          </div>
          <Preview />
        </div>
      </section>

      <section className="land-white">
        <div className="land-in">
          <h2>Problems we solve</h2>
          <table className="land-table">
            <thead><tr><th scope="col">Traditional workflow</th><th scope="col">Workspace</th></tr></thead>
            <tbody>{PROBLEMS.map(([before, now]) => <tr key={now}><td>{before}</td><td>{now}</td></tr>)}</tbody>
          </table>
        </div>
      </section>

      <section id="features">
        <div className="land-in">
          <h2>Core features</h2>
          <ul className="land-features">
            {FEATURES.map(([Icon, name, lead, more]) => (
              <li key={name}><Icon size={24} /><h3>{name}</h3><p><strong>{lead}</strong> {more}</p></li>
            ))}
          </ul>
        </div>
      </section>

      <section id="how-it-works" className="land-white">
        <div className="land-in">
          <h2>How it works</h2>
          <ol className="land-steps">
            {STEPS.map(([name, text]) => <li key={name}><h3>{name}</h3><p>{text}</p></li>)}
          </ol>
        </div>
      </section>

      <section>
        <div className="land-in land-split">
          <h2>Who it’s for</h2>
          <dl className="land-rows">{PEOPLE.map(([name, text]) => <div key={name}><dt>{name}</dt><dd>{text}</dd></div>)}</dl>
        </div>
      </section>

      <section id="security" className="land-white">
        <div className="land-in land-split">
          <div>
            <h2>Security and confidentiality</h2>
            <p className="land-note">Client matters stay between the people working on them.</p>
            <CourtDrawing />
          </div>
          <dl className="land-rows">{SECURITY.map(([name, text]) => <div key={name}><dt>{name}</dt><dd>{text}</dd></div>)}</dl>
        </div>
      </section>

      <section className="land-end">
        <div className="land-in">
          <div>
            <h2>See it with a sample case</h2>
            <p>Invited by a colleague? <Link to="/invite">Use your invitation code</Link></p>
          </div>
          <Ways />
        </div>
      </section>
    </div>
  );
}
