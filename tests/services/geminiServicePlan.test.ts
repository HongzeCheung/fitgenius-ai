import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GoalType, UserProfile, WorkoutPlan } from '../../types';

const mocks = vi.hoisted(() => ({
  backendGenerateFitnessPlan: vi.fn(),
  captureException: vi.fn(),
  mark: vi.fn(),
  measure: vi.fn(),
}));

vi.mock('../../services/backend', () => ({
  backend: {
    generateFitnessPlan: mocks.backendGenerateFitnessPlan,
  },
}));

vi.mock('../../services/monitoring', () => ({
  monitorAIRequest: (_requestName: string, requestFn: () => Promise<unknown>) => requestFn(),
  captureException: mocks.captureException,
}));

vi.mock('../../services/webVitals', () => ({
  mark: mocks.mark,
  measure: mocks.measure,
}));

const profile: UserProfile = {
  name: '运动家',
  age: 28,
  weight: 75,
  height: 180,
  goal: GoalType.MUSCLE_GAIN,
  fitnessLevel: '中级',
};

const plan: WorkoutPlan = {
  title: '一周增肌计划',
  goal: GoalType.MUSCLE_GAIN,
  schedule: [
    {
      day: '周一',
      focus: '胸肩推',
      exercises: ['卧推', '肩推'],
      duration: 60,
      notes: '控制动作节奏',
    },
  ],
};

describe('generateFitnessPlan request de-duping', () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.clearAllMocks();
  });

  it('shares one in-flight AI plan request for the same profile key', async () => {
    let resolvePlan: (value: WorkoutPlan) => void = () => {};
    mocks.backendGenerateFitnessPlan.mockReturnValue(
      new Promise<WorkoutPlan>((resolve) => {
        resolvePlan = resolve;
      })
    );

    const { generateFitnessPlan } = await import('../../services/geminiService');

    const first = generateFitnessPlan(profile);
    const second = generateFitnessPlan({ ...profile });

    expect(mocks.backendGenerateFitnessPlan).toHaveBeenCalledTimes(1);

    resolvePlan(plan);

    await expect(Promise.all([first, second])).resolves.toEqual([plan, plan]);
  });
});
