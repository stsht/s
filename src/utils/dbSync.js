const CHANNEL_NAME = 'starshots-db-sync';
const STORAGE_KEY = 'ss:db-sync';

+export function notifyDbRefresh(source = '') {
  if (typeof window === 'undefined') return;
  const payload = { type: 'db-refresh', source, at: Date.now() };
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(CHANNEL_NAME);
      ch.postMessage(payload);
      ch.close();
    }
  } catch {}
  try {
    window.localStorage?.setItem(STORAGE_KEY, `${payload.at}:${source}`);
  } catch {}
  try {
    window.dispatchEvent(new Event('ss:db-refresh'));
  } catch {}
}

+export function subscribeDbRefresh(callback) {
  if (typeof window === 'undefined' || typeof callback !== 'function') return () => {};
  let channel = null;
  let lastTriggerAt = 0;

+  const trigger = () => {
    const now = Date.now();
    if (now - lastTriggerAt < 400) return;
    lastTriggerAt = now;
    callback();
  };

+  try {
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel(CHANNEL_NAME);
      channel.addEventListener('message', (event) => {
        if (event?.data?.type === 'db-refresh') trigger();
      });
    }
  } catch {}

+  const onStorage = (event) => {
    if (event.key === STORAGE_KEY) trigger();
  };
  window.addEventListener('storage', onStorage);

+  return () => {
    window.removeEventListener('storage', onStorage);
    try { channel?.close(); } catch {}
  };
}
