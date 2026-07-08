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
import { backend } from './backend';
import { monitorAIRequest, captureException } from './monitoring';
import { mark, measure } from './webVitals';

/**
 * Simple SessionStorage Cache Helper
 */
export const Cache = {
  get: (key: string) => {
    try {
      const data = sessionStorage.getItem(`fg_cache_${key}`);
      return data ? JSON.parse(data) : null;
    } catch {
      return null;
    }
  },
  set: (key: string, value: any) => {
    try {
      sessionStorage.setItem(`fg_cache_${key}`, JSON.stringify(value));
    } catch (e) {
      console.warn('Cache set failed', e);
    }
  },
  // 生成稳定的缓存 Key
  stableKey: (prefix: string, data: any) => {
    const str = JSON.stringify(data);
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      hash = ((hash << 5) - hash) + str.charCodeAt(i);
      hash |= 0;
    }
    return `${prefix}_${hash}`;
  },
};

interface AskCoachInput {
  question: string;
  profile: UserProfile;
  logs: WorkoutLog[];
  plan?: WorkoutPlan | null;
  history?: CoachConversationMessage[];
}

const pendingPlanRequests = new Map<string, Promise<WorkoutPlan | null>>();

const captureAIException = (error: unknown, context: Record<string, any>) => {
  captureException(error instanceof Error ? error : new Error(String(error)), context);
};

const summarizeLogsForCoach = (logs: WorkoutLog[]) => {
  return logs.slice(0, 8).map((log) => ({
    date: log.date,
    title: log.title,
    duration: log.duration,
    calories: log.calories,
    exerciseCount: log.exercises?.length || 0,
    note: log.notes || '',
  }));
};

const summarizePlanForCoach = (plan?: WorkoutPlan | null) => {
  if (!plan) return null;
  return {
    title: plan.title,
    goal: plan.goal,
    schedule: plan.schedule.map((day) => ({
      day: day.day,
      focus: day.focus,
      duration: day.duration,
    })),
  };
};

export const generateFitnessPlan = async (profile: UserProfile): Promise<WorkoutPlan | null> => {
  const cacheKey = Cache.stableKey('plan', {
    goal: profile.goal,
    level: profile.fitnessLevel,
    weight: profile.weight,
  });
  const cached = Cache.get(cacheKey);
  if (cached) return cached;
  const pending = pendingPlanRequests.get(cacheKey);
  if (pending) return pending;

  const request = monitorAIRequest(
    'generateFitnessPlan',
    async () => {
      mark('ai_plan_start');

      try {
        const result = await backend.generateFitnessPlan(profile);
        if (result) Cache.set(cacheKey, result);
        return result;
      } catch (error) {
        captureAIException(error, { function: 'generateFitnessPlan', profile });
        return null;
      } finally {
        mark('ai_plan_end');
        measure('ai_plan_duration', 'ai_plan_start', 'ai_plan_end');
      }
    },
    { goal: profile.goal, level: profile.fitnessLevel }
  ).finally(() => {
    pendingPlanRequests.delete(cacheKey);
  });

  pendingPlanRequests.set(cacheKey, request);
  return request;
};

export const analyzeWorkoutHistory = async (
  logs: WorkoutLog[],
  profile: UserProfile
): Promise<AIAdvice | null> => {
  if (logs.length === 0) return null;
  const lastLogDate = logs[0]?.date || '';
  const cacheKey = Cache.stableKey('analysis', {
    logCount: logs.length,
    lastDate: lastLogDate,
    goal: profile.goal,
  });
  const cached = Cache.get(cacheKey);
  if (cached) return cached;

  return monitorAIRequest(
    'analyzeWorkoutHistory',
    async () => {
      try {
        const result = await backend.analyzeWorkoutHistory(logs, profile);
        if (result) Cache.set(cacheKey, result);
        return result;
      } catch (error) {
        captureAIException(error, { function: 'analyzeWorkoutHistory', goal: profile.goal });
        return null;
      }
    },
    { goal: profile.goal, logCount: logs.length }
  );
};

export const generateTrainingReport = async (
  logs: WorkoutLog[],
  profile: UserProfile
): Promise<TrainingReport | null> => {
  if (logs.length === 0) return null;
  const lastLogDate = logs[0]?.date || '';
  const cacheKey = Cache.stableKey('report', {
    logCount: logs.length,
    lastDate: lastLogDate,
    age: profile.age,
    goal: profile.goal,
  });

  const cached = Cache.get(cacheKey);
  if (cached) return cached;

  return monitorAIRequest(
    'generateTrainingReport',
    async () => {
      try {
        const result = await backend.generateTrainingReport(logs, profile);
        if (result) Cache.set(cacheKey, result);
        return result;
      } catch (error) {
        captureAIException(error, { function: 'generateTrainingReport', goal: profile.goal });
        return null;
      }
    },
    { goal: profile.goal, logCount: logs.length }
  );
};

export const getExerciseInsight = async (exerciseName: string): Promise<ExerciseInsight | null> => {
  const cacheKey = `insight_v2_${exerciseName}`;
  const cached = Cache.get(cacheKey);
  if (cached) return cached;

  return monitorAIRequest(
    'getExerciseInsight',
    async () => {
      try {
        const result = await backend.getExerciseInsight(exerciseName);
        if (result) Cache.set(cacheKey, result);
        return result;
      } catch (error) {
        captureAIException(error, { function: 'getExerciseInsight', exerciseName });
        return null;
      }
    },
    { exerciseName }
  );
};

export const askCoachQuestion = async ({
  question,
  profile,
  logs,
  plan,
  history = [],
}: AskCoachInput): Promise<CoachChatResponse | null> => {
  const normalizedQuestion = question.trim();
  if (!normalizedQuestion) return null;

  const context = {
    profile: {
      age: profile.age,
      weight: profile.weight,
      height: profile.height,
      goal: profile.goal,
      fitnessLevel: profile.fitnessLevel,
      weightHistory: (profile.weightHistory || []).slice(-10),
    },
    recentLogs: summarizeLogsForCoach(logs),
    currentPlan: summarizePlanForCoach(plan),
    conversationHistory: history.slice(-6),
  };

  const cacheKey = Cache.stableKey('coach_chat', {
    question: normalizedQuestion,
    context,
  });
  const cached = Cache.get(cacheKey);
  if (cached) return cached;

  return monitorAIRequest(
    'askCoachQuestion',
    async () => {
      try {
        const result = await backend.askCoachQuestion({
          question: normalizedQuestion,
          profile,
          logs,
          plan,
          history,
        });
        if (result) Cache.set(cacheKey, result);
        return result;
      } catch (error) {
        captureAIException(error, { function: 'askCoachQuestion', goal: profile.goal });
        return null;
      }
    },
    { goal: profile.goal }
  );
};
