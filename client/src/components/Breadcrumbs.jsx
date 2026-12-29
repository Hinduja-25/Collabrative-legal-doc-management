import { Link } from 'react-router-dom';

// Where the user is: [['My cases', '/cases'], ['Case name', '/cases/…'], ['Files']]. The last one is this page.
export default function Breadcrumbs({ trail }) {
  return (
    <nav className="crumbs" aria-label="Where you are">
      <ol>
        {trail.map(([label, to], i) => (
          <li key={label + i}>{to ? <Link to={to}>{label}</Link> : <span aria-current="page">{label}</span>}</li>
        ))}
      </ol>
    </nav>
  );
}
