import axios from 'axios';

export const apiClient = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '/api',
  timeout: 20000,
  withCredentials: true,
  headers: { 'Content-Type': 'application/json', 'X-Moodie-Request': '1', 'X-Moodie-Client': 'web' },
});

apiClient.interceptors.response.use(response => response, error => {
  // A request the screen cancelled on purpose (navigation, account change, a
  // superseded read) is not a failed action and must not raise the error banner.
  if (axios.isCancel(error)) return Promise.reject(error);
  if (error.response?.status === 401 && !/\/auth\/(login|register|recover|me)$/.test(error.config?.url || '')) {
    window.dispatchEvent(new Event('moodie:session-expired'));
  }
  // Recommendations are read with a POST. A failed read is shown where it belongs, not as a failed change.
  // Measuring and marking a notification read happen behind the person's back: a failure there is never theirs to fix.
  if (['post', 'patch', 'delete', 'put'].includes(error.config?.method) && !error.config?.url?.startsWith('/auth/') && !['/recommendations', '/events', '/notifications/read'].includes(error.config?.url)
    && !/^\/notifications\/\d+\/opened$/.test(error.config?.url ?? '')) {
    window.dispatchEvent(new CustomEvent('moodie:action-error', { detail: apiError(error) }));
  }
  return Promise.reject(error);
});

export const apiError = (error: unknown, fallback = 'That change could not be saved. Try again.') => {
  const message = axios.isAxiosError(error) && typeof error.response?.data?.error === 'string' ? error.response.data.error : fallback;
  // When the server itself failed, its reference for the request is shown, so a person reporting it can quote it.
  const reference = axios.isAxiosError(error) && (error.response?.status ?? 0) >= 500 && error.response?.status !== 503 ? error.response?.headers?.['x-request-id'] : undefined;
  return typeof reference === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(reference) ? `${message} (Reference ${reference})` : message;
};
export default apiClient;
