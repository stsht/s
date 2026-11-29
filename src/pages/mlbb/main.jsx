import React, { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { PasswordGate } from '../../components/PasswordGate.jsx';
import './mlbb.css';

const MlbbPage = lazy(() => import('./MlbbPage.jsx').then((module) => ({
  default: module.MlbbPage,
})));

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <PasswordGate title="MLBB Vault">
      <Suspense fallback={null}>
        <MlbbPage />
      </Suspense>
    </PasswordGate>
  </React.StrictMode>,
);
