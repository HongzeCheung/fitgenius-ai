/**
 * 应用全局 HTTP 实例
 *
 * 已配置:
 * - 自动注入 Authorization token
 * - 401/403 自动登出并刷新页面
 * - 错误自动上报到 Sentry
 * - 默认超时 15s
 */

import { HttpClient } from './client';
import { HttpError } from './types';
import { captureException } from '../monitoring';

const TOKEN_KEY = 'fg_token';
const API_BASE_URL = 'https://fit-backend-1jpe.onrender.com/api';

export const tokenStorage = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (token: string) => localStorage.setItem(TOKEN_KEY, token),
  remove: () => localStorage.removeItem(TOKEN_KEY),
  has: () => !!localStorage.getItem(TOKEN_KEY),
};

export const http = new HttpClient({
  baseURL: API_BASE_URL,
  timeout: 15000,
});

// 1. 请求拦截器: 自动注入 token
http.useRequest((config) => {
  if (config.skipAuth) return config;

  const token = tokenStorage.get();
  if (token) {
    config.headers = {
      ...config.headers,
      Authorization: `Bearer ${token}`,
    };
  }
  return config;
});

// 2. 错误拦截器: 401/403 处理 + 错误上报
http.useError((error: HttpError) => {
  // 用户取消的请求不需要处理
  if (error.isCanceled) throw error;

  // 401/403 -> 清除 token 并刷新到登录页
  if (error.status === 401 || error.status === 403) {
    tokenStorage.remove();
    // 防止重复刷新 (例如登录接口本身 401)
    if (!error.config?.skipErrorHandler) {
      window.location.reload();
    }
    throw error;
  }

  // 上报非客户端错误到 Sentry (4xx 通常是预期内的业务错误,不上报)
  if (!error.isClientError && !error.config?.skipErrorHandler) {
    captureException(new Error(error.message), {
      code: error.code,
      status: error.status,
      url: error.config?.method,
    });
  }

  throw error;
});

export { HttpError } from './types';
export type { RequestConfig, ResponseContext } from './types';
