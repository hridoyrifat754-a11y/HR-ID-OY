import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { AppErrorBoundary } from './components/AppErrorBoundary.tsx';
import {
  installLegacyPolyfills,
  isSmartTVBrowser,
  safeStorageGet,
  safeStorageRemove,
  safeStorageSet,
  unregisterAllServiceWorkersOnTV,
} from './utils/tvCompat';
import './index.css';

declare global {
  interface Window {
    __ALAM_KHAN_MOUNTED__?: boolean;
    __AK_IS_SMART_TV__?: boolean;
    __akStorageAvailable?: boolean;
    __akSessionStorageAvailable?: boolean;
    __akFinishBootSplash?: () => void;
    __akShowBootError?: (err: unknown, source?: string) => void;
    __akClearSwAndReload?: () => void;
    __applyAlamKhanUpdate?: () => void;
  }
}

// Install safe polyfills & storage checks before running React / Firebase code
installLegacyPolyfills();

const isTV = isSmartTVBrowser();

// Render a safe, dependency-free fatal error overlay using textContent if a runtime crash leaves #root empty
function renderFatalOverlay(title: string, detail: string): void {
  try {
    const existing = document.getElementById('ak-fatal-overlay');
    if (existing) {
      const msgEl = document.getElementById('ak-fatal-overlay-msg');
      if (msgEl) msgEl.textContent = detail;
      return;
    }
    const overlay = document.createElement('div');
    overlay.id = 'ak-fatal-overlay';
    overlay.setAttribute('role', 'alert');
    overlay.style.cssText =
      'position:fixed;top:0;right:0;bottom:0;left:0;z-index:2147483647;background:#0f172a;color:#f8fafc;display:flex;align-items:center;justify-content:center;padding:24px;font-family:system-ui,-apple-system,sans-serif;text-align:center;';

    const card = document.createElement('div');
    card.style.cssText =
      'max-width:460px;width:100%;background:#1e293b;border:1px solid #f87171;border-radius:16px;padding:24px;box-sizing:border-box;';

    const h = document.createElement('h2');
    h.textContent = title;
    h.style.cssText = 'margin:0 0 12px;font-size:18px;font-weight:700;color:#fecaca;';

    const pre = document.createElement('pre');
    pre.id = 'ak-fatal-overlay-msg';
    pre.textContent = detail;
    pre.style.cssText =
      'margin:0 0 16px;padding:12px;background:#0f172a;color:#e2e8f0;border-radius:8px;font-size:12px;line-height:1.45;text-align:left;white-space:pre-wrap;word-break:break-word;max-height:180px;overflow:auto;';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Reload / পুনরায় চালু করুন';
    btn.style.cssText =
      'padding:12px 24px;background:#10b981;color:#ffffff;border:none;border-radius:10px;font-size:14px;font-weight:700;cursor:pointer;';
    btn.onclick = () => {
      try {
        if (typeof window.__akClearSwAndReload === 'function') {
          window.__akClearSwAndReload();
        } else {
          window.location.reload();
        }
      } catch {
        window.location.reload();
      }
    };

    card.appendChild(h);
    card.appendChild(pre);
    card.appendChild(btn);
    overlay.appendChild(card);
    document.body.appendChild(overlay);
    if (typeof window.__akFinishBootSplash === 'function') {
      window.__akFinishBootSplash();
    }
  } catch {}
}

// Global runtime error & unhandled promise rejection fallbacks
try {
  window.addEventListener('error', (event) => {
    const rootEl = document.getElementById('root');
    const isBlankRoot = !rootEl || rootEl.childNodes.length === 0;
    const msg =
      event?.error instanceof Error
        ? `${event.error.name}: ${event.error.message}`
        : event?.message || '';
    if (!msg) return;
    const detail = event.filename
      ? `${msg}\nSource: ${event.filename}${event.lineno ? ':' + event.lineno : ''}`
      : msg;
    if (!window.__ALAM_KHAN_MOUNTED__) {
      if (typeof window.__akShowBootError === 'function') {
        window.__akShowBootError(event.error || msg, event.filename || 'runtime');
      } else {
        renderFatalOverlay('অ্যাপ চালু হতে সমস্যা হয়েছে', detail);
      }
    } else if (isBlankRoot) {
      renderFatalOverlay('অ্যাপ ক্র্যাশ করেছে', detail);
    }
  });

  window.addEventListener('unhandledrejection', (event) => {
    const rootEl = document.getElementById('root');
    const isBlankRoot = !rootEl || rootEl.childNodes.length === 0;
    const reason = event?.reason;
    const msg =
      reason instanceof Error
        ? `${reason.name}: ${reason.message}`
        : String(reason || 'Unhandled promise rejection');
    if (!window.__ALAM_KHAN_MOUNTED__) {
      if (typeof window.__akShowBootError === 'function') {
        window.__akShowBootError(reason || msg, 'unhandledrejection');
      }
    } else if (isBlankRoot) {
      renderFatalOverlay('লোডিং ত্রুটি', msg);
    }
  });
} catch {}

// Recover cleanly if a lazy-loaded JS chunk 404s after a new deployment
try {
  window.addEventListener('vite:preloadError', (event) => {
    try {
      event.preventDefault();
    } catch {}
    if (safeStorageGet('session', 'ak_chunk_reload') !== '1') {
      safeStorageSet('session', 'ak_chunk_reload', '1');
      if (typeof window.__akClearSwAndReload === 'function') {
        window.__akClearSwAndReload();
      } else {
        window.location.reload();
      }
    }
  });
} catch {}

// Mount React first so unsupported APIs on Smart TVs can NEVER block startup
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
  safeStorageRemove('session', 'ak_boot_heal');
  safeStorageRemove('session', 'ak_chunk_reload');
} catch (mountErr) {
  console.error('Fatal mount error:', mountErr);
  const detail =
    mountErr instanceof Error
      ? `${mountErr.name}: ${mountErr.message}`
      : String(mountErr || 'Mount failed');
  if (typeof window.__akShowBootError === 'function') {
    window.__akShowBootError(mountErr, 'React mount');
  } else {
    renderFatalOverlay('অ্যাপ চালু হতে পারেনি', detail);
  }
}

// Service Worker policy:
// - Smart TVs (LG webOS, Samsung Tizen, NetCast, etc.): NEVER register SW, unregister existing ones.
// - Phones / Desktops: register VitePWA SW safely in background.
if (isTV) {
  unregisterAllServiceWorkersOnTV().catch(() => {});
} else {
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
}
