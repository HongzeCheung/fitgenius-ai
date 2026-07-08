import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { http, tokenStorage } from '../../services/http';

const jsonResponse = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });

describe('JWT HTTP integration', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    tokenStorage.remove();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    tokenStorage.remove();
    vi.restoreAllMocks();
  });

  it('refreshes once and replays a request after a 401', async () => {
    let protectedCalls = 0;
    global.fetch = vi.fn().mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/auth/refresh')) {
        return Promise.resolve(
          jsonResponse({ accessToken: 'new-access-token', expiresIn: 900, tokenType: 'Bearer' })
        );
      }
      if (url.endsWith('/protected')) {
        protectedCalls += 1;
        if (protectedCalls === 1) {
          return Promise.resolve(jsonResponse({ message: 'expired' }, 401));
        }
        expect(new Headers(init?.headers).get('authorization')).toBe('Bearer new-access-token');
        return Promise.resolve(jsonResponse({ ok: true }));
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    await expect(http.get('/protected')).resolves.toEqual({ ok: true });
    expect(protectedCalls).toBe(2);
    expect(tokenStorage.get()).toBe('new-access-token');
  });

  it('uses a single refresh request for concurrent 401 responses', async () => {
    let refreshCalls = 0;
    let protectedCalls = 0;
    global.fetch = vi.fn().mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/auth/refresh')) {
        refreshCalls += 1;
        return new Promise((resolve) => {
          setTimeout(
            () =>
              resolve(
                jsonResponse({ accessToken: 'rotated-token', expiresIn: 900, tokenType: 'Bearer' })
              ),
            5
          );
        });
      }
      if (url.includes('/protected/')) {
        protectedCalls += 1;
        const authorization = new Headers(init?.headers).get('authorization');
        return Promise.resolve(
          authorization === 'Bearer rotated-token'
            ? jsonResponse({ ok: true })
            : jsonResponse({ message: 'expired' }, 401)
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const results = await Promise.all([
      http.get('/protected/one'),
      http.get('/protected/two'),
    ]);

    expect(results).toEqual([{ ok: true }, { ok: true }]);
    expect(refreshCalls).toBe(1);
    expect(protectedCalls).toBe(4);
  });
});
