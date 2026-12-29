import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import App from './App.jsx';
import './styles/tokens.css';
import './styles/base.css';
import './styles/shell.css';
import './styles/window.css';
import './styles/team.css';
import './styles/files.css';
import './styles/documents.css';
import './styles/document.css';
import './styles/panels.css';
import './styles/history.css';
import './styles/decisions.css';
import './styles/reviews.css';
import './styles/activity.css';
import './styles/search.css';
import './styles/auth.css';
import './styles/landing.css';
import './styles/cases.css';
import './styles/case.css';
import './styles/assistant.css';

// Private data must not linger in a client cache after access changes:
// queries are refetched on focus/reconnect and dropped quickly when unused.
const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: false, staleTime: 0, gcTime: 30_000, refetchOnWindowFocus: true },
  },
});

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>,
);
