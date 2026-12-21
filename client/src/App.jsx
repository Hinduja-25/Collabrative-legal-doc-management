import { Routes, Route } from 'react-router-dom';

export default function App() {
  return (
    <Routes>
      <Route path="*" element={<div className="page"><h1>Legal Workspace</h1><p>Setting up…</p></div>} />
    </Routes>
  );
}
