import './index.css';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from '@tanstack/react-router';
import { createRouter } from './router';

if (typeof window !== 'undefined') {
  window.addEventListener('unhandledrejection', event => {
    console.error('[Unhandled Rejection Caught]:', event.reason);
    event.preventDefault();
  });

  window.addEventListener('error', event => {
    console.error('[Global Error Caught]:', event.error || event.message);
  });
}

const router = createRouter();
const rootEl = document.getElementById('root');

if (rootEl) {
  createRoot(rootEl).render(
    <React.StrictMode>
      <RouterProvider router={router} />
    </React.StrictMode>
  );
}
