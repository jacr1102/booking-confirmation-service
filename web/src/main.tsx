import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { apiClient } from './api.ts';
import { App } from './App.tsx';
import './styles.css';

const container = document.getElementById('root');
if (container === null) {
  throw new Error('The page has no #root element');
}
createRoot(container).render(
  <StrictMode>
    <App api={apiClient} />
  </StrictMode>,
);
