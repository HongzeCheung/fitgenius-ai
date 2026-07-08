import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GoalType, WorkoutPlan } from '../../types';

const originalFetch = global.fetch;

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

const nextUserPlan: WorkoutPlan = {
  ...plan,
  title: '新账号计划',
  schedule: [
    {
      day: '周二',
      focus: '下肢力量',
      exercises: ['深蹲', '硬拉'],
      duration: 70,
      notes: '先完成充分热身',
    },
  ],
};

const jsonResponse = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });

describe('backend active plan request de-duping', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('shares one in-flight GET /plan request across concurrent callers', async () => {
    const fetchSpy = vi.fn<typeof fetch>();
    let resolveFetch: (response: Response) => void = () => {};

    fetchSpy.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        })
    );
    global.fetch = fetchSpy;

    const { backend } = await import('../../services/backend');

    const first = backend.getActivePlan();
    const second = backend.getActivePlan();

    await Promise.resolve();

    expect(fetchSpy).toHaveBeenCalledTimes(1);

    resolveFetch(jsonResponse(plan));

    await expect(Promise.all([first, second])).resolves.toEqual([plan, plan]);
  });

  it('returns the short-lived cached plan without issuing a second GET', async () => {
    const fetchSpy = vi.fn().mockResolvedValue(jsonResponse(plan));
    global.fetch = fetchSpy;

    const { backend } = await import('../../services/backend');

    await expect(backend.getActivePlan()).resolves.toEqual(plan);
    await expect(backend.getActivePlan()).resolves.toEqual(plan);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('updates the local active-plan cache after saving', async () => {
    const fetchSpy = vi.fn().mockResolvedValue(jsonResponse({ ok: true }));
    global.fetch = fetchSpy;

    const { backend } = await import('../../services/backend');

    await backend.saveActivePlan(plan);
    await expect(backend.getActivePlan()).resolves.toEqual(plan);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0]?.[1]?.method).toBe('POST');
  });

  it('clears the cached plan after login so the next user fetches their own plan', async () => {
    const fetchSpy = vi.fn<typeof fetch>().mockImplementation((input, init) => {
      const url = String(input);
      const method = init?.method || 'GET';

      if (url.endsWith('/auth/login')) {
        return Promise.resolve(
          jsonResponse({
            accessToken: 'next-user-token',
            expiresIn: 900,
            tokenType: 'Bearer',
            user: { id: '2', username: 'next', name: 'Next User' },
          })
        );
      }
      if (url.endsWith('/plan') && method === 'POST') {
        return Promise.resolve(jsonResponse({ ok: true }));
      }
      if (url.endsWith('/plan') && method === 'GET') {
        return Promise.resolve(jsonResponse(nextUserPlan));
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });
    global.fetch = fetchSpy;

    const { backend } = await import('../../services/backend');

    await backend.saveActivePlan(plan);
    await backend.login('next', 'password');

    await expect(backend.getActivePlan()).resolves.toEqual(nextUserPlan);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });
});
