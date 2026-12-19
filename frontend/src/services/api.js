import axios from 'axios';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || '/api/v1';

let accessTokenMemory = null;
let authFailureHandler = null;
let refreshPromise = null;

export function setAccessToken(token) {
  accessTokenMemory = token;
  if (token) {
    sessionStorage.setItem('dharti_access_token', token);
  } else {
    sessionStorage.removeItem('dharti_access_token');
  }
}

export function getAccessToken() {
  if (!accessTokenMemory) {
    accessTokenMemory = sessionStorage.getItem('dharti_access_token');
  }
  return accessTokenMemory;
}

export function setAuthFailureHandler(fn) {
  authFailureHandler = fn;
}

export const api = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
});

api.interceptors.request.use((config) => {
  const token = getAccessToken();
  if (token && !config.headers.Authorization) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;
    const status = error?.response?.status;
    const isAuthRoute =
      originalRequest?.url?.includes('/auth/login') ||
      originalRequest?.url?.includes('/auth/refresh');

    if (status === 401 && !originalRequest?._retry && !isAuthRoute) {
      originalRequest._retry = true;
      try {
        // Single-flight refresh rotation so parallel 401s don't trigger reuse detection
        if (!refreshPromise) {
          refreshPromise = axios
            .post(`${API_BASE_URL}/auth/refresh`, {}, { withCredentials: true })
            .then((res) => {
              const newToken = res.data?.data?.accessToken;
              if (!newToken) throw new Error('Missing refreshed access token');
              setAccessToken(newToken);
              return newToken;
            })
            .finally(() => {
              refreshPromise = null;
            });
        }
        const freshToken = await refreshPromise;
        originalRequest.headers.Authorization = `Bearer ${freshToken}`;
        return api(originalRequest);
      } catch (refreshError) {
        setAccessToken(null);
        if (authFailureHandler) authFailureHandler();
        return Promise.reject(refreshError);
      }
    }

    return Promise.reject(error);
  }
);

export async function unwrap(promise) {
  const res = await promise;
  return res.data?.data;
}
