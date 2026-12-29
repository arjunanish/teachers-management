import axios from 'axios';

const getCleanBaseUrl = () => {
  const rawEnv = import.meta.env.VITE_API_URL?.trim();
  const envUrl = rawEnv && rawEnv !== 'undefined' && rawEnv !== 'null' ? rawEnv : '';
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

const readStoredToken = (key) => {
  if (typeof window === 'undefined') return null;
  const fromSession = sessionStorage.getItem(key);
  if (fromSession && fromSession !== 'undefined' && fromSession !== 'null') {
    return fromSession;
  }
  return null;
};

const writeStoredToken = (key, value) => {
  if (typeof window === 'undefined' || !value) return;
  sessionStorage.setItem(key, value);
};

const isJwtExpiringSoon = (token, bufferSeconds = 20) => {
  if (!token || typeof token !== 'string') return true;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const jsonPayload = decodeURIComponent(
      atob(base64)
        .split('')
        .map((c) => `%${(`00${c.charCodeAt(0).toString(16)}`).slice(-2)}`)
        .join('')
    );
    const decoded = JSON.parse(jsonPayload);
    if (!decoded?.exp) return false;
    const nowSec = Math.floor(Date.now() / 1000);
    return Number(decoded.exp) <= nowSec + bufferSeconds;
  } catch {
    return false;
  }
};

let activePrincipalDeptId = null;
let activePrincipalStream = '';

const SESSION_AUTH_KEYS = [
  'access_token',
  'refresh_token',
  'user',
  'role_choice_confirmed',
  'hod_active_mode',
  'teacher_active_mode',
  'hod_english_stream',
  'hod_pg_department_id',
  'hod_pg_programme',
  'hod_academic_level',
  'principal_scoped_department_id',
  'principal_hod_english_stream',
];

const LOCAL_AUTH_KEYS = [
  'access_token',
  'refresh_token',
  'user',
  'hod_active_mode',
  'teacher_active_mode',
];

export const clearClientSession = ({ includeTokens = true } = {}) => {
  activePrincipalDeptId = null;
  activePrincipalStream = '';

  if (typeof sessionStorage !== 'undefined') {
    SESSION_AUTH_KEYS.forEach((key) => {
      if (!includeTokens && (key === 'access_token' || key === 'refresh_token' || key === 'user')) {
        return;
      }
      sessionStorage.removeItem(key);
    });
  }

  if (typeof localStorage !== 'undefined') {
    LOCAL_AUTH_KEYS.forEach((key) => {
      if (!includeTokens && (key === 'access_token' || key === 'refresh_token' || key === 'user')) {
        return;
      }
      localStorage.removeItem(key);
    });
  }

  if (includeTokens && typeof document !== 'undefined' && document.cookie) {
    ['csrftoken', 'sessionid', 'access_token', 'refresh_token'].forEach((name) => {
      document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
    });
  }
};

const clearSessionAndRedirect = () => {
  clearClientSession({ includeTokens: true });
  if (typeof window !== 'undefined' && !isPublicAuthPath()) {
    window.location.replace('/login');
  }
};

const refreshAccessToken = async () => {
  if (refreshPromise) {
    return refreshPromise;
  }

  const refreshToken = readStoredToken('refresh_token');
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
      writeStoredToken('access_token', newAccessToken);
      if (res.data?.refresh) {
        writeStoredToken('refresh_token', res.data.refresh);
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

const hasExplicitHeader = (headers, key) => {
  if (!headers) return false;
  if (typeof headers.has === 'function') {
    return Boolean(headers.has(key));
  }
  const target = key.toLowerCase();
  return Object.keys(headers).some(
    (k) => k.toLowerCase() === target && headers[k] !== undefined && headers[k] !== null && headers[k] !== ''
  );
};

const isPrincipalDeptScopedRoute = (pathname = '') =>
  /^\/principal\/(departments|hods|faculty|students)/.test(pathname);

const isHodPortalRoute = (pathname = '') =>
  pathname.startsWith('/hod') && !pathname.startsWith('/hod/role-chooser');

// Scoped department helpers for Principal drilldown into HOD views
export const setPrincipalScopedDepartment = (departmentId, stream = '') => {
  activePrincipalDeptId = departmentId ? String(departmentId) : null;
  activePrincipalStream = stream ? String(stream) : '';
  if (typeof sessionStorage !== 'undefined') {
    if (activePrincipalDeptId) {
      sessionStorage.setItem('principal_scoped_department_id', activePrincipalDeptId);
    } else {
      sessionStorage.removeItem('principal_scoped_department_id');
    }
    if (activePrincipalStream) {
      sessionStorage.setItem('principal_hod_english_stream', activePrincipalStream);
    } else {
      sessionStorage.removeItem('principal_hod_english_stream');
    }
  }
};

export const clearPrincipalScopedDepartment = () => {
  activePrincipalDeptId = null;
  activePrincipalStream = '';
  if (typeof sessionStorage !== 'undefined') {
    sessionStorage.removeItem('principal_scoped_department_id');
    sessionStorage.removeItem('principal_hod_english_stream');
  }
};

// Request Interceptor: Offline Guard + Duplicate Mutation Lock + Tab-Scoped Token
apiClient.interceptors.request.use(
  async (config) => {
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

    const reqUrl = String(config.url || '');
    const isAuthRequest =
      reqUrl.includes('/auth/login') ||
      reqUrl.includes('/auth/refresh') ||
      reqUrl.includes('/auth/logout') ||
      reqUrl.includes('/auth/register') ||
      reqUrl.includes('/auth/password-reset');

    // 3. Attach tab-scoped access token (proactively refreshing if expired), X-HOD-Stream, and Principal X-Department-Id
    let accessToken = readStoredToken('access_token');
    const refreshToken = readStoredToken('refresh_token');
    if (!isAuthRequest && refreshToken && (!accessToken || isJwtExpiringSoon(accessToken))) {
      try {
        accessToken = await refreshAccessToken();
      } catch {
        accessToken = readStoredToken('access_token');
      }
    }

    if (accessToken && !isAuthRequest) {
      config.headers = config.headers || {};
      config._sentAccessToken = accessToken;
      setRequestHeader(config.headers, 'Authorization', `Bearer ${accessToken}`);
      try {
        const rawUser = sessionStorage.getItem('user');
        const parsedUser = rawUser ? JSON.parse(rawUser) : null;
        const role = parsedUser?.role;
        const activePath = typeof window !== 'undefined' ? window.location.pathname : '';

        if (!isAuthRequest && role === 'HOD') {
          const inHodContext =
            isHodPortalRoute(activePath) &&
            sessionStorage.getItem('hod_active_mode') !== 'FACULTY';
          if (inHodContext && !hasExplicitHeader(config.headers, 'X-HOD-Stream')) {
            const streamPref = sessionStorage.getItem('hod_english_stream');
            if (streamPref) {
              setRequestHeader(config.headers, 'X-HOD-Stream', streamPref);
            }
          }
          if (inHodContext && !hasExplicitHeader(config.headers, 'X-Department-Id')) {
            const pgDeptId = config.departmentId || sessionStorage.getItem('hod_pg_department_id');
            if (pgDeptId) {
              setRequestHeader(config.headers, 'X-Department-Id', String(pgDeptId));
            }
          }
        } else if (!isAuthRequest && role === 'PRINCIPAL') {
          const inPrincipalDeptScope = isPrincipalDeptScopedRoute(activePath);
          if (!inPrincipalDeptScope && !config.departmentId) {
            sessionStorage.removeItem('principal_scoped_department_id');
            sessionStorage.removeItem('principal_hod_english_stream');
          }
          const scopedDept =
            config.departmentId ||
            (inPrincipalDeptScope
              ? activePrincipalDeptId || sessionStorage.getItem('principal_scoped_department_id')
              : null);
          if (scopedDept && !hasExplicitHeader(config.headers, 'X-Department-Id')) {
            setRequestHeader(config.headers, 'X-Department-Id', String(scopedDept));
          }
          const scopedStream = inPrincipalDeptScope
            ? activePrincipalStream || sessionStorage.getItem('principal_hod_english_stream')
            : '';
          if (scopedStream && !hasExplicitHeader(config.headers, 'X-HOD-Stream')) {
            setRequestHeader(config.headers, 'X-HOD-Stream', scopedStream);
          }
        } else if (config.departmentId && !hasExplicitHeader(config.headers, 'X-Department-Id')) {
          setRequestHeader(config.headers, 'X-Department-Id', String(config.departmentId));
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
      const latestAccess = readStoredToken('access_token');
      if (isPublicAuthPath() && !readStoredToken('refresh_token')) {
        return Promise.reject(error);
      }
      originalRequest._retry = true;
      try {
        const newAccessToken =
          latestAccess && originalRequest._sentAccessToken && latestAccess !== originalRequest._sentAccessToken
            ? latestAccess
            : await refreshAccessToken();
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