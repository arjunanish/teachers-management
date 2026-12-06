import axios from 'axios';

const getCleanBaseUrl = () => {
  const envUrl = import.meta.env.VITE_API_URL?.trim();
  const rawUrl =
    envUrl ||
    (import.meta.env.DEV
      ? 'http://localhost:8000/api/v1'
      : 'https://students-management-backend-5sct.onrender.com/api/v1');

  let clean = rawUrl.replace(/\/+$/, '');

  if (!clean.endsWith('/api/v1')) {
    if (clean.endsWith('/api')) {
      clean += '/v1';
    } else {
      clean += '/api/v1';
    }
  }
  return clean;
};

const BASE_URL = getCleanBaseUrl();

// Track active write requests (POST/PUT/PATCH/DELETE) to block duplicate submissions
const inFlightMutations = new Map();

// Prevent parallel /auth/refresh/ calls during token rotation
let refreshPromise = null;

const getMutationKey = (config) => {
  const method = (config.method || 'get').toLowerCase();
  if (!['post', 'put', 'patch', 'delete'].includes(method)) return null;
  const bodyStr =
    typeof config.data === 'string'
      ? config.data
      : config.data instanceof FormData
      ? 'form-data'
      : JSON.stringify(config.data || {});
  return `${method}:${config.url}:${bodyStr}`;
};

const PUBLIC_AUTH_PATHS = ['/login', '/register', '/forgot-password', '/unauthorized'];

const isPublicAuthPath = () => {
  if (typeof window === 'undefined') return false;
  return PUBLIC_AUTH_PATHS.some((p) => window.location.pathname.startsWith(p));
};

const clearSessionAndRedirect = () => {
  sessionStorage.removeItem('access_token');
  sessionStorage.removeItem('refresh_token');
  sessionStorage.removeItem('user');
  if (typeof window !== 'undefined' && !isPublicAuthPath()) {
    window.location.href = '/login';
  }
};

const refreshAccessToken = async () => {
  if (refreshPromise) {
    return refreshPromise;
  }

  const refreshToken = sessionStorage.getItem('refresh_token');
  if (!refreshToken) {
    clearSessionAndRedirect();
    throw new Error('Missing refresh token');
  }

  refreshPromise = axios
    .post(
      `${BASE_URL}/auth/refresh/`,
      { refresh: refreshToken },
      { timeout: 10000 }
    )
    .then((res) => {
      const newAccessToken = res.data?.access;
      if (!newAccessToken) {
        throw new Error('No access token returned on refresh');
      }
      sessionStorage.setItem('access_token', newAccessToken);
      if (res.data?.refresh) {
        sessionStorage.setItem('refresh_token', res.data.refresh);
      }
      return newAccessToken;
    })
    .catch((refreshErr) => {
      clearSessionAndRedirect();
      throw refreshErr;
    })
    .finally(() => {
      refreshPromise = null;
    });

  return refreshPromise;
};

const apiClient = axios.create({
  baseURL: BASE_URL,
  timeout: 15000, // 15s global timeout to prevent silent hangs on slow networks
  headers: {
    'Content-Type': 'application/json',
  },
});

const setRequestHeader = (headers, key, value) => {
  if (!headers) return;
  if (typeof headers.set === 'function') {
    headers.set(key, value);
  } else {
    headers[key] = value;
  }
};

// Request Interceptor: Offline Guard + Duplicate Mutation Lock + Tab-Scoped Token
apiClient.interceptors.request.use(
  (config) => {
    // 1. Immediate offline check before firing any network request
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      const offlineError = new Error('OFFLINE_NETWORK_ERROR');
      offlineError.isOffline = true;
      offlineError.userMessage =
        'No internet connection. Your changes were NOT saved. Reconnect and try again.';
      return Promise.reject(offlineError);
    }

    // 2. Duplicate write-request lock (blocks double-clicks / retry storms)
    const mutationKey = getMutationKey(config);
    if (mutationKey && !config._allowDuplicate) {
      if (inFlightMutations.has(mutationKey)) {
        const dupError = new Error('DUPLICATE_REQUEST_BLOCKED');
        dupError.isDuplicate = true;
        dupError.userMessage =
          'This save request is already in progress. Please wait for it to finish.';
        return Promise.reject(dupError);
      }
      inFlightMutations.set(mutationKey, Date.now());
      config._mutationKey = mutationKey;
    }

    // 3. Attach tab-scoped access token and active English HOD stream header (HOD-only)
    const accessToken = sessionStorage.getItem('access_token');
    if (accessToken) {
      config.headers = config.headers || {};
      setRequestHeader(config.headers, 'Authorization', `Bearer ${accessToken}`);
      try {
        const rawUser = sessionStorage.getItem('user');
        const parsedUser = rawUser ? JSON.parse(rawUser) : null;
        if (parsedUser?.role === 'HOD') {
          const streamPref = sessionStorage.getItem('hod_english_stream');
          if (streamPref) {
            setRequestHeader(config.headers, 'X-HOD-Stream', streamPref);
          }
        }
      } catch {
        // Ignore malformed user storage cleanly
      }
    }

    return config;
  },
  (error) => Promise.reject(error)
);

// Response Interceptor: Release Lock + Normalize Network Errors + Silent Refresh
apiClient.interceptors.response.use(
  (response) => {
    if (response.config?._mutationKey) {
      inFlightMutations.delete(response.config._mutationKey);
    }
    return response;
  },
  async (error) => {
    const originalRequest = error.config || {};

    // Always release mutation lock on failure
    if (originalRequest._mutationKey) {
      inFlightMutations.delete(originalRequest._mutationKey);
    }

    // Normalize network drop / timeout errors so UI never falsely reports success
    if (
      error.isOffline ||
      error.code === 'ERR_NETWORK' ||
      error.message === 'Network Error'
    ) {
      error.userMessage =
        'Network connection lost. Changes were NOT saved to the server.';
      return Promise.reject(error);
    }

    if (error.code === 'ECONNABORTED') {
      error.userMessage =
        'Server took too long to respond (Timeout). Refresh the page to check if your action completed before retrying.';
      return Promise.reject(error);
    }

    const reqUrl = String(originalRequest.url || '');
    const isAuthEndpoint =
      reqUrl.includes('/auth/login') ||
      reqUrl.includes('/auth/refresh') ||
      reqUrl.includes('/auth/logout') ||
      reqUrl.includes('/auth/register') ||
      reqUrl.includes('/auth/password-reset');

    // Silent JWT refresh using this tab's refresh_token (never hijack public auth pages when unauthenticated)
    if (error.response?.status === 401 && !originalRequest._retry && !isAuthEndpoint) {
      if (isPublicAuthPath() && !sessionStorage.getItem('refresh_token')) {
        return Promise.reject(error);
      }
      originalRequest._retry = true;
      try {
        const newAccessToken = await refreshAccessToken();
        originalRequest.headers = originalRequest.headers || {};
        setRequestHeader(originalRequest.headers, 'Authorization', `Bearer ${newAccessToken}`);
        return apiClient(originalRequest);
      } catch (refreshErr) {
        return Promise.reject(refreshErr);
      }
    }

    // Attach clean fallback message for UI components
    if (!error.userMessage) {
      error.userMessage =
        error.response?.data?.detail ||
        error.response?.data?.message ||
        'An unexpected server error occurred.';
    }

    return Promise.reject(error);
  }
);

export default apiClient;