import React, { createContext, useContext, useState, useEffect } from 'react';
import apiClient from '../api/client';

const AuthContext = createContext(null);

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Hydrate user session from this tab's sessionStorage
    const savedUser = sessionStorage.getItem('user');
    const token = sessionStorage.getItem('access_token');
    if (savedUser && token) {
      try {
        setUser(JSON.parse(savedUser));
      } catch {
        sessionStorage.clear();
      }
    }
    setLoading(false);
  }, []);

  const login = async (username, password) => {
    const response = await apiClient.post('/auth/login/', { username, password });
    const { access, refresh, user: userData } = response.data;

    sessionStorage.removeItem('role_choice_confirmed');
    sessionStorage.removeItem('hod_active_mode');
    sessionStorage.removeItem('teacher_active_mode');
    sessionStorage.removeItem('hod_english_stream');
    sessionStorage.removeItem('hod_pg_department_id');
    sessionStorage.removeItem('hod_pg_programme');
    sessionStorage.removeItem('principal_scoped_department_id');
    sessionStorage.removeItem('principal_hod_english_stream');
    localStorage.removeItem('hod_active_mode');
    localStorage.removeItem('teacher_active_mode');

    // Save tokens and user info isolated to this browser tab
    sessionStorage.setItem('access_token', access);
    sessionStorage.setItem('refresh_token', refresh);
    sessionStorage.setItem('user', JSON.stringify(userData));

    setUser(userData);
    return userData;
  };

  const logout = async () => {
    const refreshToken = sessionStorage.getItem('refresh_token');
    if (refreshToken) {
      try {
        await apiClient.post('/auth/logout/', { refresh: refreshToken });
      } catch (err) {
        console.error('Logout failed on server:', err);
      }
    }
    sessionStorage.removeItem('access_token');
    sessionStorage.removeItem('refresh_token');
    sessionStorage.removeItem('user');
    sessionStorage.removeItem('role_choice_confirmed');
    sessionStorage.removeItem('hod_active_mode');
    sessionStorage.removeItem('teacher_active_mode');
    sessionStorage.removeItem('hod_english_stream');
    sessionStorage.removeItem('hod_pg_department_id');
    sessionStorage.removeItem('hod_pg_programme');
    sessionStorage.removeItem('principal_scoped_department_id');
    sessionStorage.removeItem('principal_hod_english_stream');
    localStorage.removeItem('access_token');
    localStorage.removeItem('refresh_token');
    localStorage.removeItem('user');
    localStorage.removeItem('hod_active_mode');
    localStorage.removeItem('teacher_active_mode');
    setUser(null);
    window.location.href = '/login';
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