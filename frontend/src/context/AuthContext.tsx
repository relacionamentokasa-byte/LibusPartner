import React, { createContext, useContext, useState, useEffect } from 'react';
import { apiRequest, clearSession, AUTH_UNAUTHORIZED_EVENT } from '../services/api';

export interface User {
  id: string;
  name: string;
  email: string;
  role: 'ADMIN' | 'GESTOR' | 'TECNICO';
  mustChangePassword?: boolean;
  signatureImage?: string | null;
  workspaceId?: string;
  workspaceKey?: string;
  workspaceName?: string;
}

interface AuthContextType {
  user: User | null;
  token: string | null;
  login: (email: string, pass: string) => Promise<User>;
  logout: () => void;
  updateUser: (partialUser: Partial<User>) => void;
  isLoading: boolean;
}

const AuthContext = createContext<AuthContextType>({} as AuthContextType);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem('libus_token'));
  const [user, setUser] = useState<User | null>(() => {
    const saved = localStorage.getItem('libus_user');
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch {
        return null;
      }
    }
    return null;
  });
  const [isLoading, setIsLoading] = useState(() => {
    const savedToken = localStorage.getItem('libus_token');
    const savedUser = localStorage.getItem('libus_user');
    return Boolean(savedToken && !savedUser);
  });

  const logout = () => {
    clearSession();
    setToken(null);
    setUser(null);
  };

  useEffect(() => {
    const handleUnauthorized = () => {
      logout();
      if (window.location.pathname !== '/login') {
        window.location.href = '/login';
      }
    };

    window.addEventListener(AUTH_UNAUTHORIZED_EVENT, handleUnauthorized);
    return () => {
      window.removeEventListener(AUTH_UNAUTHORIZED_EVENT, handleUnauthorized);
    };
  }, []);

  useEffect(() => {
    async function validateSession() {
      if (!token) {
        setIsLoading(false);
        return;
      }
      try {
        const data = await apiRequest('/auth/me');
        if (data?.user) {
          setUser(data.user);
          localStorage.setItem('libus_user', JSON.stringify(data.user));
        }
      } catch (err) {
        logout();
      } finally {
        setIsLoading(false);
      }
    }
    validateSession();
  }, [token]);

  const updateUser = (partialUser: Partial<User>) => {
    setUser(prev => {
      if (!prev) return null;
      const updated = { ...prev, ...partialUser };
      localStorage.setItem('libus_user', JSON.stringify(updated));
      return updated;
    });
  };

  const login = async (email: string, pass: string): Promise<User> => {
    const data = await apiRequest('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password: pass })
    });
    localStorage.setItem('libus_token', data.token);
    localStorage.setItem('libus_user', JSON.stringify(data.user));
    setToken(data.token);
    setUser(data.user);
    setIsLoading(false);
    return data.user;
  };

  return (
    <AuthContext.Provider value={{ user, token, login, logout, updateUser, isLoading }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);

