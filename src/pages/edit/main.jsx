import React, { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { PasswordGate } from '../../components/PasswordGate.jsx';
import './edit.css';

const EditPage = lazy(() => import('./EditPage.jsx').then((module) => ({
  default: module.EditPage,
})));

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <PasswordGate title="Editor">
      <Suspense fallback={null}>
        <EditPage />
      </Suspense>
    </PasswordGate>
  </React.StrictMode>,
);
