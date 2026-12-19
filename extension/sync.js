'use strict';

/*
 * Transport to the Atlas native host (native-host/atlas_host.py), which reads
 * and writes the shared files in ~/Atlas. This file knows nothing about the
 * data model: it connects, reconnects, and moves text.
 *
 *   AtlasSync.start({ onHello(msg), onChanged(file, body), onStatus(status, detail), onError(message) })
 *   AtlasSync.write(file, body)  -> Promise, resolves on the host's ack
 *   AtlasSync.status             -> off | connecting | live | missing | lost
 *
 * Without the host installed (or outside the extension) status becomes
 * "missing"/"off" and the app keeps using chrome.storage.local as before.
 */
(() => {
  const HOST = 'com.lukewoods.atlas';
  const WRITE_TIMEOUT = 8000;
  const MISSING = /not found|forbidden|not allowed/i;

  let handlers = {};
  let port = null;
  let timer = null;
  let attempts = 0;
  let nextId = 1;
  const waiting = new Map();

  const Sync = {
    supported: !!globalThis.chrome?.runtime?.connectNative,
    status: 'off',
    detail: '',

    start(h) {
      handlers = h || {};
      connect();
    },

    reconnect() {
      clearTimeout(timer);
      attempts = 0;
      if (port) {
        const p = port;
        port = null;
        try {
          p.disconnect();
        } catch {}
        failAll('reconnecting');
      }
      connect();
    },

    write(file, body) {
      return new Promise((resolve, reject) => {
        if (!port || Sync.status !== 'live') return reject(new Error('not connected'));
        const id = nextId++;
        const t = setTimeout(() => {
          waiting.delete(id);
          reject(new Error('timeout'));
        }, WRITE_TIMEOUT);
        waiting.set(id, { resolve, reject, t });
        try {
          port.postMessage({ type: 'write', id, file, body });
        } catch (e) {
          clearTimeout(t);
          waiting.delete(id);
          reject(e);
        }
      });
    }
  };

  function set(status, detail = '') {
    Sync.status = status;
    Sync.detail = detail;
    handlers.onStatus?.(status, detail);
  }

  function failAll(why) {
    for (const [id, w] of waiting) {
      clearTimeout(w.t);
      w.reject(new Error(why));
      waiting.delete(id);
    }
  }

  function connect() {
    if (port || !Sync.supported) {
      if (!Sync.supported) set('off', 'Native messaging is not available here.');
      return;
    }
    set('connecting');
    let p;
    try {
      p = chrome.runtime.connectNative(HOST);
    } catch (e) {
      return set('missing', e.message);
    }
    port = p;
    let heard = false;

    p.onMessage.addListener(m => {
      if (port !== p || !m) return;
      if (!heard) {
        heard = true;
        attempts = 0;
      }
      if (m.type === 'state') {
        set('live');
        handlers.onHello?.(m);
      } else if (m.type === 'changed') {
        handlers.onChanged?.(m.file, m.body);
      } else if (m.type === 'ack' || (m.type === 'error' && waiting.has(m.id))) {
        const w = waiting.get(m.id);
        if (!w) return;
        waiting.delete(m.id);
        clearTimeout(w.t);
        if (m.type === 'ack') w.resolve();
        else w.reject(new Error(m.message || 'write failed'));
      } else if (m.type === 'error') {
        handlers.onError?.(m.message || 'host error');
      }
    });

    p.onDisconnect.addListener(() => {
      const err = chrome.runtime.lastError?.message || '';
      if (port !== p) return;
      port = null;
      failAll('disconnected');
      if (!heard && MISSING.test(err)) return set('missing', err);
      set('lost', err);
      attempts = Math.min(attempts + 1, 6);
      timer = setTimeout(connect, Math.min(30000, 500 * 2 ** attempts));
    });

    try {
      p.postMessage({ type: 'hello' });
    } catch {}
  }

  globalThis.AtlasSync = Sync;
})();
