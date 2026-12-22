import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { AppErrorBoundary } from './components/AppErrorBoundary.tsx';
import './index.css';

declare global {
  interface Window {
    __ALAM_KHAN_MOUNTED__?: boolean;
    __akFinishBootSplash?: () => void;
    __akClearSwAndReload?: () => void;
    __applyAlamKhanUpdate?: () => void;
  }
}

// Recover cleanly if a lazy-loaded JS chunk 404s after a new deployment
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  try {
    if (sessionStorage.getItem('ak_chunk_reload') !== '1') {
      sessionStorage.setItem('ak_chunk_reload', '1');
      if (typeof window.__akClearSwAndReload === 'function') {
        window.__akClearSwAndReload();
      } else {
        window.location.reload();
      }
    }
  } catch {
    window.location.reload();
  }
});

// Register VitePWA Service Worker with automatic background update detection
// Ensures Android PWA / WebAPK receives website updates without re-installing APK
const updateSW = registerSW({
  immediate: true,
  onNeedRefresh() {
    window.__applyAlamKhanUpdate = () => {
      updateSW(true);
    };
    window.dispatchEvent(new CustomEvent('alam-khan-sw-update'));
  },
  onRegisteredSW(_swUrl, registration) {
    if (registration) {
      // Periodically check for updates every 15 minutes and whenever app regains focus
      setInterval(() => {
        if (navigator.onLine) {
          registration.update().catch(() => {});
        }
      }, 15 * 60 * 1000);

      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && navigator.onLine) {
          registration.update().catch(() => {});
        }
      });
    }
  },
});

const rootEl = document.getElementById('root')!;
createRoot(rootEl).render(
  <AppErrorBoundary>
    <App />
  </AppErrorBoundary>
);

// Signal to inline boot watchdog that React mounted cleanly and dismiss splash smoothly
window.__ALAM_KHAN_MOUNTED__ = true;
if (typeof window.__akFinishBootSplash === 'function') {
  window.__akFinishBootSplash();
}
try {
  sessionStorage.removeItem('ak_boot_heal');
  sessionStorage.removeItem('ak_chunk_reload');
} catch {}
