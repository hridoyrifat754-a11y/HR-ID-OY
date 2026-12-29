import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { AppErrorBoundary } from './components/AppErrorBoundary.tsx';
import './index.css';

declare global {
  interface Window {
    __ALAM_KHAN_MOUNTED__?: boolean;
    __akStorageAvailable?: boolean;
    __akFinishBootSplash?: () => void;
    __akShowBootError?: (err: unknown, source?: string) => void;
    __akClearSwAndReload?: () => void;
    __applyAlamKhanUpdate?: () => void;
  }
}

function safeSessionGet(key: string): string | null {
  try {
    return typeof window !== 'undefined' && window.sessionStorage
      ? window.sessionStorage.getItem(key)
      : null;
  } catch {
    return null;
  }
}

function safeSessionSet(key: string, value: string): void {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.setItem(key, value);
    }
  } catch {}
}

function safeSessionRemove(key: string): void {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.removeItem(key);
    }
  } catch {}
}

// Secondary safeguard if main.tsx runs before inline head polyfills (e.g. direct test runners)
try {
  if (typeof window !== 'undefined' && window.crypto && typeof window.crypto.randomUUID !== 'function') {
    const cryptoObj = window.crypto as Crypto & { randomUUID?: () => string };
    cryptoObj.randomUUID = (() => {
      const bytes = new Uint8Array(16);
      if (typeof window.crypto.getRandomValues === 'function') {
        window.crypto.getRandomValues(bytes);
      } else {
        for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
      }
      bytes[6] = (bytes[6] & 0x0f) | 0x40;
      bytes[8] = (bytes[8] & 0x3f) | 0x80;
      const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    }) as Crypto['randomUUID'];
  }
} catch {}

// Recover cleanly if a lazy-loaded JS chunk 404s after a new deployment
try {
  window.addEventListener('vite:preloadError', (event) => {
    try {
      event.preventDefault();
    } catch {}
    if (safeSessionGet('ak_chunk_reload') !== '1') {
      safeSessionSet('ak_chunk_reload', '1');
      if (typeof window.__akClearSwAndReload === 'function') {
        window.__akClearSwAndReload();
      } else {
        window.location.reload();
      }
    }
  });
} catch {}

// Mount React first so unsupported Service Worker or storage APIs on Smart TVs can NEVER block startup
try {
  const rootEl = document.getElementById('root');
  if (!rootEl) {
    throw new Error('Root container (#root) not found in DOM.');
  }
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
  safeSessionRemove('ak_boot_heal');
  safeSessionRemove('ak_chunk_reload');
} catch (mountErr) {
  console.error('Fatal mount error:', mountErr);
  if (typeof window.__akShowBootError === 'function') {
    window.__akShowBootError(mountErr, 'React mount');
  }
}

// Register VitePWA Service Worker safely (never crash older Smart TVs or restricted WebViews)
try {
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    const updateSW = registerSW({
      immediate: true,
      onNeedRefresh() {
        window.__applyAlamKhanUpdate = () => {
          try {
            updateSW(true);
          } catch {
            window.location.reload();
          }
        };
        try {
          window.dispatchEvent(new CustomEvent('alam-khan-sw-update'));
        } catch {}
      },
      onRegisteredSW(_swUrl, registration) {
        if (registration && typeof registration.update === 'function') {
          // Periodically check for updates every 15 minutes and whenever app regains focus
          setInterval(() => {
            try {
              if (navigator.onLine) {
                registration.update().catch(() => {});
              }
            } catch {}
          }, 15 * 60 * 1000);

          try {
            document.addEventListener('visibilitychange', () => {
              try {
                if (document.visibilityState === 'visible' && navigator.onLine) {
                  registration.update().catch(() => {});
                }
              } catch {}
            });
          } catch {}
        }
      },
      onRegisterError(err) {
        console.warn('Service Worker registration skipped:', err);
      },
    });
  }
} catch (swErr) {
  console.warn('Service Worker not supported in this browser:', swErr);
}
