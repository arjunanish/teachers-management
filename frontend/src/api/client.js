import axios from 'axios';

const envApiUrl = import.meta.env.VITE_API_URL;
if (!envApiUrl) {
  console.warn(
    '[apiClient] WARNING: VITE_API_URL environment variable is not defined. Falling back to default backend URL:',
    'https://students-management-backend-5sct.onrender.com/api/v1'
  );
}
const BASE_URL = envApiUrl || 'https://students-management-backend-5sct.onrender.com/api/v1';

const apiClient = axios.create({
  baseURL: BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Request interceptor: Read access token from sessionStorage
apiClient.interceptors.request.use(
  (config) => {
    const accessToken = sessionStorage.getItem('access_token');
    if (accessToken) {
      config.headers['Authorization'] = `Bearer ${accessToken}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Response interceptor: Silent refresh using this tab's refresh_token
apiClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;

    if (error.response?.status === 401 && !originalRequest._retry) {
      originalRequest._retry = true;
      const refreshToken = sessionStorage.getItem('refresh_token');

      if (refreshToken) {
        try {
          const res = await axios.post(`${BASE_URL}/auth/refresh/`, {
            refresh: refreshToken,
          });

          const newAccessToken = res.data.access;
          sessionStorage.setItem('access_token', newAccessToken);
          
          // Rotate refresh token if provided
          if (res.data.refresh) {
            sessionStorage.setItem('refresh_token', res.data.refresh);
          }

          originalRequest.headers['Authorization'] = `Bearer ${newAccessToken}`;
          return apiClient(originalRequest);
        } catch (refreshErr) {
          // Token is dead or blacklisted: purge session for THIS tab only
          sessionStorage.removeItem('access_token');
          sessionStorage.removeItem('refresh_token');
          sessionStorage.removeItem('user');
          window.location.href = '/login';
          return Promise.reject(refreshErr);
        }
      } else {
        sessionStorage.removeItem('access_token');
        sessionStorage.removeItem('refresh_token');
        sessionStorage.removeItem('user');
        window.location.href = '/login';
      }
    }
    return Promise.reject(error);
  }
);

export default apiClient;
