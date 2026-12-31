export async function api(path, options = {}) {
  const response = await fetch(`/api${path}`, {
    credentials: 'same-origin', ...options,
    headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && !['/auth/me','/auth/login','/auth/register'].includes(path)) {
      window.dispatchEvent(new Event('redstore-session-expired'));
    }
    const error = new Error(data.error || `Request failed (${response.status})`);
    error.status = response.status;
    throw error;
  }
  return data;
}
export const send = (path, body = {}, method = 'POST') => api(path, { method, body: JSON.stringify(body) });
export const money = paise => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(paise / 100);
export const dateTime = value => new Date(value).toLocaleString();
