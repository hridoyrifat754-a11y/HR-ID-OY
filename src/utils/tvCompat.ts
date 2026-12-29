/**
 * Smart TV / legacy browser compatibility helpers.
 * Detects LG webOS, Samsung Tizen, NetCast, BRAVIA, Viera, Roku, PlayStation, etc.,
 * installs safe ES5-friendly runtime fallbacks, and handles Service Worker cleanup on TVs.
 */

const SMART_TV_UA_PATTERN =
  /webOS|Web0S|Tizen|SmartTV|SMART-TV|NetCast|BRAVIA|Viera|Roku|PlayStation|HbbTV|Android TV|GoogleTV|CrKey|Hisense|Opera TV|InettvBrowser|Xbox|AppleTV|\bTV\b/i;

export function isSmartTVBrowser(): boolean {
  if (typeof window !== 'undefined') {
    const win = window as unknown as { __AK_IS_SMART_TV__?: boolean };
    if (typeof win.__AK_IS_SMART_TV__ === 'boolean') {
      return win.__AK_IS_SMART_TV__;
    }
  }
  if (typeof navigator === 'undefined') return false;
  try {
    const ua = navigator.userAgent || '';
    const isTv = SMART_TV_UA_PATTERN.test(ua);
    if (typeof window !== 'undefined') {
      (window as unknown as { __AK_IS_SMART_TV__?: boolean }).__AK_IS_SMART_TV__ = isTv;
    }
    return isTv;
  } catch {
    return false;
  }
}

export function safeStorageGet(storage: 'local' | 'session', key: string): string | null {
  try {
    if (typeof window === 'undefined') return null;
    const store = storage === 'local' ? window.localStorage : window.sessionStorage;
    return store ? store.getItem(key) : null;
  } catch {
    return null;
  }
}

export function safeStorageSet(storage: 'local' | 'session', key: string, value: string): boolean {
  try {
    if (typeof window === 'undefined') return false;
    const store = storage === 'local' ? window.localStorage : window.sessionStorage;
    if (!store) return false;
    store.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function safeStorageRemove(storage: 'local' | 'session', key: string): void {
  try {
    if (typeof window === 'undefined') return;
    const store = storage === 'local' ? window.localStorage : window.sessionStorage;
    if (store) store.removeItem(key);
  } catch {}
}

export function isStorageAvailable(storage: 'local' | 'session'): boolean {
  const probeKey = '__ak_storage_tv_probe__';
  try {
    if (typeof window === 'undefined') return false;
    const store = storage === 'local' ? window.localStorage : window.sessionStorage;
    if (!store) return false;
    store.setItem(probeKey, '1');
    store.removeItem(probeKey);
    return true;
  } catch {
    return false;
  }
}

export function installLegacyPolyfills(): void {
  if (typeof window === 'undefined') return;

  // globalThis
  try {
    if (typeof globalThis === 'undefined') {
      (window as unknown as { globalThis: typeof window }).globalThis = window;
    }
  } catch {}

  // Object.hasOwn
  try {
    const obj = Object as unknown as {
      hasOwn?: (target: object, prop: PropertyKey) => boolean;
    };
    if (typeof obj.hasOwn !== 'function') {
      obj.hasOwn = function hasOwn(target: object, prop: PropertyKey): boolean {
        return Object.prototype.hasOwnProperty.call(target, prop);
      };
    }
  } catch {}

  // Promise.prototype.finally
  try {
    if (
      typeof Promise !== 'undefined' &&
      Promise.prototype &&
      typeof Promise.prototype.finally !== 'function'
    ) {
      Promise.prototype.finally = function finallyPolyfill<T>(
        this: Promise<T>,
        onFinally?: (() => void) | null
      ): Promise<T> {
        const P = this.constructor as PromiseConstructor;
        return this.then(
          (val) => P.resolve(typeof onFinally === 'function' ? onFinally() : undefined).then(() => val),
          (reason) =>
            P.resolve(typeof onFinally === 'function' ? onFinally() : undefined).then(() => {
              throw reason;
            })
        );
      };
    }
  } catch {}

  // queueMicrotask
  try {
    if (typeof window.queueMicrotask !== 'function') {
      window.queueMicrotask = (callback: VoidFunction) => {
        if (typeof Promise !== 'undefined' && typeof Promise.resolve === 'function') {
          Promise.resolve()
            .then(callback)
            .catch((err) => {
              setTimeout(() => {
                throw err;
              }, 0);
            });
        } else {
          setTimeout(callback, 0);
        }
      };
    }
  } catch {}

  // crypto.randomUUID
  try {
    if (window.crypto && typeof window.crypto.randomUUID !== 'function') {
      const cryptoObj = window.crypto as Crypto & { randomUUID?: () => string };
      cryptoObj.randomUUID = (() => {
        const bytes = new Array<number>(16);
        if (typeof window.crypto.getRandomValues === 'function' && typeof Uint8Array !== 'undefined') {
          const arr = new Uint8Array(16);
          window.crypto.getRandomValues(arr);
          for (let i = 0; i < 16; i++) bytes[i] = arr[i];
        } else {
          for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
        }
        bytes[6] = (bytes[6] & 0x0f) | 0x40;
        bytes[8] = (bytes[8] & 0x3f) | 0x80;
        let hex = '';
        for (let i = 0; i < 16; i++) {
          const part = bytes[i].toString(16);
          hex += (part.length === 1 ? '0' : '') + part;
          if (i === 3 || i === 5 || i === 7 || i === 9) hex += '-';
        }
        return hex;
      }) as Crypto['randomUUID'];
    }
  } catch {}

  // AbortSignal.timeout
  try {
    if (
      typeof AbortSignal !== 'undefined' &&
      typeof (AbortSignal as unknown as { timeout?: (ms: number) => AbortSignal }).timeout !== 'function' &&
      typeof AbortController !== 'undefined'
    ) {
      (AbortSignal as unknown as { timeout: (ms: number) => AbortSignal }).timeout = (ms: number) => {
        const controller = new AbortController();
        setTimeout(() => {
          try {
            const err =
              typeof DOMException !== 'undefined'
                ? new DOMException('The operation timed out.', 'TimeoutError')
                : new Error('The operation timed out.');
            controller.abort(err);
          } catch {
            controller.abort();
          }
        }, ms);
        return controller.signal;
      };
    }
  } catch {}

  // Storage availability flags
  try {
    const win = window as unknown as {
      __akStorageAvailable?: boolean;
      __akSessionStorageAvailable?: boolean;
    };
    win.__akStorageAvailable = isStorageAvailable('local');
    win.__akSessionStorageAvailable = isStorageAvailable('session');
  } catch {}
}

export async function unregisterAllServiceWorkersOnTV(): Promise<void> {
  try {
    if (typeof navigator !== 'undefined' && navigator.serviceWorker && typeof navigator.serviceWorker.getRegistrations === 'function') {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(
        regs.map((reg) => {
          try {
            return reg.unregister().catch(() => false);
          } catch {
            return Promise.resolve(false);
          }
        })
      );
    }
  } catch {}

  try {
    if (typeof window !== 'undefined' && 'caches' in window && window.caches && typeof window.caches.keys === 'function') {
      const keys = await window.caches.keys();
      await Promise.all(
        keys.map((key) => {
          try {
            return window.caches.delete(key).catch(() => false);
          } catch {
            return Promise.resolve(false);
          }
        })
      );
    }
  } catch {}
}
