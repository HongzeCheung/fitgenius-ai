/**
 * 应用全局 HTTP 实例：内存 Access Token、HttpOnly Refresh Cookie、401 单飞续签。
 */

import { HttpClient } from './client';
import { HttpError } from './types';
import { captureException } from '../monitoring';

interface TokenResponse {
  accessToken: string;
  expiresIn: number;
  tokenType: 'Bearer';
}

export const AUTH_LOGOUT_EVENT = 'fitgenius:auth-logout';
const API_BASE_URL =
  import.meta.env.VITE_API_URL || 'https://fit-backend-1jpe.onrender.com/api';

let accessToken: string | null = null;
let refreshPromise: Promise<TokenResponse> | null = null;

// Remove the legacy long-lived token once after upgrading. It must not remain in Web Storage.
try {
  localStorage.removeItem('fg_token');
} catch {
  // Storage may be disabled by browser privacy settings; auth still works in memory.
}

export const tokenStorage = {
  get: () => accessToken,
  set: (token: string) => {
    accessToken = token;
  },
  remove: () => {
    accessToken = null;
  },
  has: () => Boolean(accessToken),
};

const publishLoggedOut = () => {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(AUTH_LOGOUT_EVENT));
  }
};

export const http = new HttpClient({
  baseURL: API_BASE_URL,
  timeout: 15000,
});

const refreshAccessToken = (): Promise<TokenResponse> => {
  if (refreshPromise) return refreshPromise;

  const executeRefresh = () =>
    http.post<TokenResponse>('/auth/refresh', undefined, {
      skipAuth: true,
      skipAuthRefresh: true,
      skipErrorHandler: true,
      credentials: 'include',
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
    });

  // Web Locks serializes refresh rotation across same-origin tabs when supported.
  const refreshRequest =
    typeof navigator !== 'undefined' && navigator.locks
      ? navigator.locks.request('fitgenius-refresh-token', executeRefresh)
      : executeRefresh();

  refreshPromise = refreshRequest
    .then((response) => {
      tokenStorage.set(response.accessToken);
      return response;
    })
    .finally(() => {
      refreshPromise = null;
    });

  return refreshPromise;
};

export const restoreSession = async (): Promise<boolean> => {
  if (tokenStorage.has()) return true;
  try {
    await refreshAccessToken();
    return true;
  } catch {
    tokenStorage.remove();
    return false;
  }
};

// Request interceptor: credentials are required for the scoped refresh cookie.
http.useRequest((config) => {
  const headers = new Headers(config.headers);
  headers.set('X-Requested-With', 'XMLHttpRequest');
  const nextConfig = {
    ...config,
    credentials: 'include' as const,
    headers,
  };
  if (config.skipAuth) return nextConfig;

  const token = tokenStorage.get();
  if (token) {
    nextConfig.headers.set('Authorization', `Bearer ${token}`);
  }
  return nextConfig;
});

http.useError(async (error: HttpError) => {
  if (error.isCanceled) throw error;

  const config = error.config;
  const canRefresh =
    error.status === 401 &&
    !config?.skipAuth &&
    !config?.skipAuthRefresh &&
    !config?._authRetry &&
    Boolean(config?._requestUrl);

  if (canRefresh) {
    try {
      await refreshAccessToken();
      return http.request(config!._requestUrl!, {
        ...config,
        _authRetry: true,
      });
    } catch (refreshError) {
      const refreshHttpError = refreshError as HttpError;
      if (refreshHttpError.status === 401 || refreshHttpError.status === 403) {
        tokenStorage.remove();
        publishLoggedOut();
      }
      throw refreshError;
    }
  }

  if (error.status === 401 && !config?.skipErrorHandler) {
    tokenStorage.remove();
    publishLoggedOut();
    throw error;
  }

  if (!error.isClientError && !config?.skipErrorHandler) {
    captureException(new Error(error.message), {
      code: error.code,
      status: error.status,
      method: error.config?.method,
    });
  }

  throw error;
});

export { HttpError } from './types';
export type { RequestConfig, ResponseContext } from './types';
