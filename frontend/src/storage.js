const memory = new Map();
export function readStorage(key, session = false) {
  const fallbackKey = (session ? 'session:' : 'local:') + key;
  if (memory.has(fallbackKey)) return memory.get(fallbackKey);
  try { return (session ? sessionStorage : localStorage).getItem(key); }
  catch { return null; }
}
export function writeStorage(key, value, session = false) {
  const fallbackKey = (session ? 'session:' : 'local:') + key;
  try {
    const storage = session ? sessionStorage : localStorage;
    if (value === null) storage.removeItem(key); else storage.setItem(key, value);
    memory.delete(fallbackKey);
  } catch { memory.set(fallbackKey, value); }
}
