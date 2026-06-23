/**
 * 后端 API 客户端
 *
 * 基于统一的 HttpClient,具备:
 * - 自动 token 注入
 * - 401/403 自动登出
 * - 失败重试 (指数退避)
 * - 超时控制
 * - 错误上报
 */

import { UserProfile, WorkoutLog, WorkoutPlan } from '../types';
import { http, tokenStorage, HttpError } from './http';

interface AuthResponse {
  token: string;
  user?: { id: string; username: string };
}

export const backend = {
  // ==================== Auth ====================

  async login(username: string, password: string): Promise<AuthResponse> {
    const data = await http.post<AuthResponse>(
      '/auth/login',
      { username, password },
      { skipAuth: true, skipErrorHandler: true }
    );
    if (data?.token) tokenStorage.set(data.token);
    return data;
  },

  async register(username: string, password: string): Promise<AuthResponse> {
    const data = await http.post<AuthResponse>(
      '/auth/register',
      { username, password },
      { skipAuth: true, skipErrorHandler: true }
    );
    if (data?.token) tokenStorage.set(data.token);
    return data;
  },

  logout() {
    tokenStorage.remove();
  },

  hasToken() {
    return tokenStorage.has();
  },

  // ==================== Profile ====================

  async getUserProfile(): Promise<UserProfile | null> {
    return http
      .get<UserProfile>('/profile', { retries: 2 })
      .catch((error: HttpError) => {
        if (error.isClientError) return null;
        return null;
      });
  },

  async saveUserProfile(profile: UserProfile): Promise<void> {
    await http.post('/profile', profile);
  },

  // ==================== Weight ====================

  async addWeightLog(weight: number): Promise<{ success: boolean }> {
    return http.post('/weight', { weight });
  },

  // ==================== Workout Logs ====================

  async getWorkoutLogs(): Promise<WorkoutLog[]> {
    return http
      .get<WorkoutLog[]>('/logs', { retries: 2 })
      .catch(() => []);
  },

  async addWorkoutLog(log: WorkoutLog): Promise<void> {
    await http.post('/logs', log);
  },

  // ==================== Workout Plan ====================

  async getActivePlan(): Promise<WorkoutPlan | null> {
    return http
      .get<WorkoutPlan>('/plan', { retries: 2 })
      .catch(() => null);
  },

  async saveActivePlan(plan: WorkoutPlan): Promise<void> {
    await http.post('/plan', plan);
  },
};
