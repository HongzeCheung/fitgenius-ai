import type { Candidate, Review, Change } from '../training/engine';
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

import {
  AIAdvice,
  CoachChatResponse,
  CoachConversationMessage,
  ExerciseInsight,
  TrainingReport,
  UserProfile,
  WorkoutLog,
  WorkoutPlan,
} from '../types';
import { http, tokenStorage, restoreSession, HttpError } from './http';

interface AuthResponse {
  accessToken?: string;
  token?: string;
  expiresIn: number;
  tokenType: 'Bearer';
  user: { id: string; username: string; name: string };
}

interface AskCoachRequest {
  question: string;
  profile: UserProfile;
  logs: WorkoutLog[];
  plan?: WorkoutPlan | null;
  history?: CoachConversationMessage[];
}

const ACTIVE_PLAN_CACHE_TTL_MS = 5000;

let activePlanRequest: Promise<WorkoutPlan | null> | null = null;
let activePlanCache: { value: WorkoutPlan | null; expiresAt: number } | null = null;
let activePlanMutationVersion = 0;

const getCachedActivePlan = () => {
  if (!activePlanCache || activePlanCache.expiresAt <= Date.now()) return undefined;
  return activePlanCache.value;
};

const setActivePlanCache = (plan: WorkoutPlan | null) => {
  activePlanCache = {
    value: plan,
    expiresAt: Date.now() + ACTIVE_PLAN_CACHE_TTL_MS,
  };
};

const clearActivePlanState = () => {
  activePlanMutationVersion += 1;
  activePlanRequest = null;
  activePlanCache = null;
};

const persistAuthToken = (data: AuthResponse) => {
  const token = data.accessToken || data.token;
  if (!token) {
    throw new Error('登录响应缺少访问令牌');
  }
  tokenStorage.set(token);
};

export const backend = {
  // ==================== Auth ====================

  async login(username: string, password: string, rememberMe = true): Promise<AuthResponse> {
    const data = await http.post<AuthResponse>(
      '/auth/login',
      { username, password, rememberMe },
      { skipAuth: true, skipAuthRefresh: true, skipErrorHandler: true }
    );
    persistAuthToken(data);
    clearActivePlanState();
    return data;
  },

  async register(username: string, password: string, rememberMe = true): Promise<AuthResponse> {
    const data = await http.post<AuthResponse>(
      '/auth/register',
      { username, password, rememberMe },
      { skipAuth: true, skipAuthRefresh: true, skipErrorHandler: true }
    );
    persistAuthToken(data);
    clearActivePlanState();
    return data;
  },

  async logout(): Promise<void> {
    try {
      await http.post('/auth/logout', undefined, {
        skipAuth: true,
        skipAuthRefresh: true,
        skipErrorHandler: true,
      });
    } finally {
      tokenStorage.remove();
      clearActivePlanState();
    }
  },

  async logoutAll(): Promise<void> {
    try {
      await http.post('/auth/logout-all');
    } finally {
      tokenStorage.remove();
      clearActivePlanState();
    }
  },

  hasToken() {
    return tokenStorage.has();
  },

  restoreSession,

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
    const cached = getCachedActivePlan();
    if (cached !== undefined) return cached;
    if (activePlanRequest) return activePlanRequest;

    const requestVersion = activePlanMutationVersion;
    activePlanRequest = http
      .get<WorkoutPlan>('/plan')
      .then((plan) => {
        if (requestVersion === activePlanMutationVersion) {
          setActivePlanCache(plan);
          return plan;
        }
        const latestCached = getCachedActivePlan();
        return latestCached === undefined ? null : latestCached;
      })
      .catch(() => {
        if (requestVersion === activePlanMutationVersion) {
          setActivePlanCache(null);
        }
        return null;
      })
      .finally(() => {
        activePlanRequest = null;
      });

    return activePlanRequest;
  },

  async saveActivePlan(plan: WorkoutPlan, onlyIfAbsent = false): Promise<WorkoutPlan> {
    const saved = await http.post<WorkoutPlan>(onlyIfAbsent ? '/plan/starter' : '/plan', plan);
    if (saved?.schedule) plan = saved;
    activePlanMutationVersion += 1;
    setActivePlanCache(plan);
    return plan;
  },

  async saveSession(log: WorkoutLog) {
    const saved = await http.post<WorkoutLog>('/logs', log);
    if (!saved?.sessionId || saved.sessionId !== log.sessionId) throw new Error('Session not confirmed');
    return saved;
  },

  async adjust(plan: WorkoutPlan, changes: Change[]) {
    const saved = await http.post<WorkoutPlan>('/plan/adjust', {
      planId: plan._id, version: plan.__v ?? 0, changes,
    });
    activePlanMutationVersion++;
    setActivePlanCache(saved);
    return saved;
  },

  review(id: string, candidates: Candidate[]) {
    return http.post<Review>('/ai/review', { id, candidates }, { timeout: 60000 });
  },

  // ==================== AI ====================

  async generateFitnessPlan(profile: UserProfile): Promise<WorkoutPlan | null> {
    return http.post<WorkoutPlan | null>('/ai/plan', { profile }, { timeout: 60000 });
  },

  async analyzeWorkoutHistory(logs: WorkoutLog[], profile: UserProfile): Promise<AIAdvice | null> {
    return http.post<AIAdvice | null>('/ai/analysis', { logs, profile }, { timeout: 60000, retries: 1 });
  },

  async generateTrainingReport(logs: WorkoutLog[], profile: UserProfile): Promise<TrainingReport | null> {
    return http.post<TrainingReport | null>('/ai/report', { logs, profile }, { timeout: 60000, retries: 1 });
  },

  async getExerciseInsight(exerciseName: string): Promise<ExerciseInsight | null> {
    return http.post<ExerciseInsight | null>('/ai/exercise-insight', { exerciseName }, { timeout: 60000, retries: 1 });
  },

  async askCoachQuestion(payload: AskCoachRequest): Promise<CoachChatResponse | null> {
    return http.post<CoachChatResponse | null>('/ai/coach', payload, { timeout: 60000, retries: 1 });
  },
};
