import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import './styles.css';
import './experience.css';
import './workbench.css';
import './classroom.css';
import './components/maic-player.css';
import './maic-experience.css';
import './journey.css';
import './mentor.css';
import './studio.css';
import './components/code.css';
import './focus.css';
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
);
