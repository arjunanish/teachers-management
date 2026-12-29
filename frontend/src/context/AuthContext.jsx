import { createContext, useContext, useState } from 'react';
import apiClient, { clearClientSession } from '../api/client';

const AuthContext = createContext(null);

const readInitialUser = () => {
  if (typeof window === 'undefined') return null;
  const savedUser = sessionStorage.getItem('user');
  const token = sessionStorage.getItem('access_token');
  if (savedUser && token) {
    try {
      return JSON.parse(savedUser);
    } catch {
      clearClientSession();
    }
  }
  return null;
};

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(readInitialUser);
  const loading = false;

  const login = async (username, password) => {
    const response = await apiClient.post('/auth/login/', { username, password });
    const { access, refresh, user: userData } = response.data;

    clearClientSession({ includeTokens: false });

    // Save tokens and user info isolated to this browser tab
    sessionStorage.setItem('access_token', access);
    sessionStorage.setItem('refresh_token', refresh);
    sessionStorage.setItem('user', JSON.stringify(userData));

    setUser(userData);
    return userData;
  };

  const logout = () => {
    const refreshToken = sessionStorage.getItem('refresh_token');

    // Clear client session immediately so React Router never retains stale auth state
    clearClientSession();
    setUser(null);

    if (refreshToken) {
      apiClient
        .post('/auth/logout/', { refresh: refreshToken }, { timeout: 5000 })
        .catch((err) => {
          console.error('Logout failed on server:', err);
        });
    }
  };

  const updateUser = (partialUser) => {
    setUser((prev) => {
      if (!prev) return prev;
      const merged = { ...prev, ...partialUser };
      try {
        sessionStorage.setItem('user', JSON.stringify(merged));
      } catch {
        // Ignore storage serialization errors
      }
      return merged;
    });
  };

  // Derive isAuthenticated directly from existence of user and token
  const isAuthenticated = !!user;

  return (
    <AuthContext.Provider value={{ user, isAuthenticated, login, logout, updateUser, loading }}>
      {!loading && children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);