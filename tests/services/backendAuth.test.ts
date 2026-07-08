import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const originalFetch = global.fetch;

const jsonResponse = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });

describe('backend auth token persistence', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('stores accessToken returned by the current auth API', async () => {
    global.fetch = vi.fn().mockResolvedValue(
      jsonResponse({
        accessToken: 'current-access-token',
        expiresIn: 900,
        tokenType: 'Bearer',
        user: { id: '1', username: 'tianyu16', name: '田雨' },
      })
    );

    const { backend } = await import('../../services/backend');

    await backend.login('tianyu16', 'password');

    expect(backend.hasToken()).toBe(true);
  });

  it('stores legacy token responses defensively', async () => {
    global.fetch = vi.fn().mockResolvedValue(
      jsonResponse({
        token: 'legacy-token',
        expiresIn: 900,
        tokenType: 'Bearer',
        user: { id: '1', username: 'tianyu16', name: '田雨' },
      })
    );

    const { backend } = await import('../../services/backend');

    await backend.login('tianyu16', 'password');

    expect(backend.hasToken()).toBe(true);
  });
});
