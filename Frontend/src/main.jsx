import 'reflect-metadata';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { PollarProvider } from '@pollar/react';
import '@pollar/react/styles.css';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import './styles/global.css';
import './styles/pwa-mobile.css';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary>
      <PollarProvider client={{
        apiKey: import.meta.env.VITE_POLLAR_KEY,
      }} appConfig={{
        // Reemplazo LOCAL de la config del dashboard (el dashboard no expone la
        // seccion Wallets en esta version). Replica fiel de la config remota
        // verificada via API, pero con chains habilitadas y wallet al login.
        application: {
          name: 'Autogestión Inmobiliaria',
          network: 'testnet',
          chains: ['SOLANA', 'STELLAR'],
          walletProvisioning: 'AT_LOGIN',
          walletCustodyMode: 'INTERNAL',
          signConfirmation: { mode: 'PROMPT', windowSeconds: 300, maxUsd: '50' },
        },
        styles: {
          theme: 'light',
          providers: { x: false, apple: false, github: false, google: true, discord: false },
          accentColor: '#005DB4',
          emailEnabled: true,
          embeddedWallets: true,
          authentikEnabled: false,
        },
      }}>
        <App />
      </PollarProvider>
    </ErrorBoundary>
  </StrictMode>
);
