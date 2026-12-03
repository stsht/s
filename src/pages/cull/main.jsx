import React, { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { PasswordGate } from '../../components/PasswordGate.jsx';
import './cull.css';

const CullPage = lazy(() => import('./CullPage.jsx').then((module) => ({
  default: module.CullPage,
})));

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <PasswordGate title="Culling">
      <Suspense fallback={null}>
        <CullPage />
      </Suspense>
    </PasswordGate>
  </React.StrictMode>,
);