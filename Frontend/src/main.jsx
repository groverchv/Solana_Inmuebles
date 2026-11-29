import 'reflect-metadata';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { PollarProvider } from '@pollar/react';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import './styles/global.css';
import './styles/pwa-mobile.css';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary>
      <PollarProvider client={{
        apiKey: import.meta.env.VITE_POLLAR_KEY,
        baseUrl: import.meta.env.DEV ? '/pollar-sdk' : undefined,
      }}>
        <App />
      </PollarProvider>
    </ErrorBoundary>
  </StrictMode>
);
