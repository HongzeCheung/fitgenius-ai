/**
 * HttpClient 单元测试
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { HttpClient } from '../../services/http/client';
import { HttpError } from '../../services/http/types';

describe('HttpClient', () => {
  let client: HttpClient;
  const originalFetch = global.fetch;

  beforeEach(() => {
    client = new HttpClient({ baseURL: 'https://api.test.com' });
  });

  afterEach(() => {
    global.fetch = originalFetch;
    vi.clearAllMocks();
  });

  // ========== URL 构建 ==========

  describe('URL building', () => {
    it('should join base URL and path correctly', async () => {
      const fetchSpy = vi.fn().mockResolvedValue(
        new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })
      );
      global.fetch = fetchSpy;

      await client.get('/users');

      expect(fetchSpy).toHaveBeenCalledWith(
        'https://api.test.com/users',
        expect.any(Object)
      );
    });

    it('should not add base URL for absolute URLs', async () => {
      const fetchSpy = vi.fn().mockResolvedValue(
        new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })
      );
      global.fetch = fetchSpy;

      await client.get('https://other.com/data');

      expect(fetchSpy).toHaveBeenCalledWith(
        'https://other.com/data',
        expect.any(Object)
      );
    });

    it('should append query params', async () => {
      const fetchSpy = vi.fn().mockResolvedValue(
        new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })
      );
      global.fetch = fetchSpy;

      await client.get('/users', { params: { page: 1, limit: 20, search: 'foo' } });

      const calledUrl = fetchSpy.mock.calls[0]?.[0];
      expect(calledUrl).toContain('page=1');
      expect(calledUrl).toContain('limit=20');
      expect(calledUrl).toContain('search=foo');
    });

    it('should skip undefined params', async () => {
      const fetchSpy = vi.fn().mockResolvedValue(
        new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })
      );
      global.fetch = fetchSpy;

      await client.get('/users', { params: { page: 1, limit: undefined } });

      const calledUrl = fetchSpy.mock.calls[0]?.[0];
      expect(calledUrl).toContain('page=1');
      expect(calledUrl).not.toContain('limit');
    });
  });

  // ========== 请求体序列化 ==========

  describe('Body serialization', () => {
    it('should JSON stringify object body', async () => {
      const fetchSpy = vi.fn().mockResolvedValue(
        new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })
      );
      global.fetch = fetchSpy;

      await client.post('/users', { name: 'Alice', age: 30 });

      const init = fetchSpy.mock.calls[0]?.[1];
      expect(init?.body).toBe('{"name":"Alice","age":30}');
    });

    it('should pass FormData as-is', async () => {
      const fetchSpy = vi.fn().mockResolvedValue(
        new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })
      );
      global.fetch = fetchSpy;

      const formData = new FormData();
      formData.append('file', 'data');

      await client.post('/upload', formData);

      const init = fetchSpy.mock.calls[0]?.[1];
      expect(init?.body).toBe(formData);
    });
  });

  // ========== 响应解析 ==========

  describe('Response parsing', () => {
    it('should parse JSON responses', async () => {
      global.fetch = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ id: 1, name: 'test' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      );

      const result = await client.get<{ id: number; name: string }>('/users/1');

      expect(result).toEqual({ id: 1, name: 'test' });
    });

    it('should handle 204 No Content', async () => {
      global.fetch = vi.fn().mockResolvedValue(
        new Response(null, { status: 204 })
      );

      const result = await client.delete('/users/1');

      expect(result).toBeUndefined();
    });

    it('should handle empty JSON body', async () => {
      global.fetch = vi.fn().mockResolvedValue(
        new Response('', {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      );

      const result = await client.get('/empty');
      expect(result).toBeUndefined();
    });
  });

  // ========== 错误处理 ==========

  describe('Error handling', () => {
    it('should throw HttpError on 4xx response', async () => {
      global.fetch = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ message: 'Not Found' }), {
          status: 404,
          headers: { 'content-type': 'application/json' },
        })
      );

      await expect(client.get('/missing')).rejects.toMatchObject({
        code: 'HTTP_ERROR',
        status: 404,
        message: 'Not Found',
      });
    });

    it('should throw HttpError on 5xx response', async () => {
      global.fetch = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ message: 'Server Error' }), {
          status: 500,
          headers: { 'content-type': 'application/json' },
        })
      );

      await expect(client.get('/error')).rejects.toMatchObject({
        code: 'HTTP_ERROR',
        status: 500,
      });
    });

    it('should classify network errors', async () => {
      global.fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));

      try {
        await client.get('/test');
        expect.fail('Should have thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(HttpError);
        expect((error as HttpError).code).toBe('NETWORK_ERROR');
        expect((error as HttpError).isNetworkError).toBe(true);
      }
    });

    it('should distinguish client and server errors', async () => {
      const clientError = new HttpError('Bad request', 'HTTP_ERROR', 400);
      const serverError = new HttpError('Server down', 'HTTP_ERROR', 502);

      expect(clientError.isClientError).toBe(true);
      expect(clientError.isServerError).toBe(false);
      expect(serverError.isClientError).toBe(false);
      expect(serverError.isServerError).toBe(true);
    });
  });

  // ========== 重试机制 ==========

  describe('Retry mechanism', () => {
    it('should retry on 5xx errors', async () => {
      let callCount = 0;
      global.fetch = vi.fn().mockImplementation(() => {
        callCount++;
        if (callCount < 3) {
          return Promise.resolve(
            new Response('{}', {
              status: 500,
              headers: { 'content-type': 'application/json' },
            })
          );
        }
        return Promise.resolve(
          new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        );
      });

      const result = await client.get('/flaky', {
        retries: 3,
        retryDelay: () => 0, // 测试时跳过延迟
      });

      expect(callCount).toBe(3);
      expect(result).toEqual({ ok: true });
    });

    it('should NOT retry on 4xx errors', async () => {
      let callCount = 0;
      global.fetch = vi.fn().mockImplementation(() => {
        callCount++;
        return Promise.resolve(
          new Response(JSON.stringify({ message: 'Bad Request' }), {
            status: 400,
            headers: { 'content-type': 'application/json' },
          })
        );
      });

      await expect(
        client.get('/bad', { retries: 3, retryDelay: () => 0 })
      ).rejects.toMatchObject({ status: 400 });

      expect(callCount).toBe(1); // 只调用一次
    });

    it('should give up after exhausting retries', async () => {
      let callCount = 0;
      global.fetch = vi.fn().mockImplementation(() => {
        callCount++;
        return Promise.resolve(
          new Response('{}', {
            status: 500,
            headers: { 'content-type': 'application/json' },
          })
        );
      });

      await expect(
        client.get('/always-fail', { retries: 2, retryDelay: () => 0 })
      ).rejects.toMatchObject({ status: 500 });

      expect(callCount).toBe(3); // 1 次 + 2 次重试
    });
  });

  // ========== 拦截器 ==========

  describe('Interceptors', () => {
    it('should apply request interceptors', async () => {
      const fetchSpy = vi.fn().mockResolvedValue(
        new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })
      );
      global.fetch = fetchSpy;

      client.useRequest((config) => {
        config.headers = { ...config.headers, 'X-Custom': 'test' };
        return config;
      });

      await client.get('/test');

      const init = fetchSpy.mock.calls[0]?.[1];
      expect((init?.headers as Record<string, string>)['X-Custom']).toBe('test');
    });

    it('should apply response interceptors', async () => {
      global.fetch = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ data: 'original' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      );

      client.useResponse((context) => {
        context.data = { data: 'transformed' } as typeof context.data;
        return context;
      });

      const result = await client.get('/test');

      expect(result).toEqual({ data: 'transformed' });
    });

    it('should call error interceptors on failure', async () => {
      global.fetch = vi.fn().mockResolvedValue(
        new Response('{}', { status: 500, headers: { 'content-type': 'application/json' } })
      );

      const errorHandler = vi.fn((err) => {
        throw err;
      });
      client.useError(errorHandler);

      await expect(client.get('/fail')).rejects.toBeInstanceOf(HttpError);
      expect(errorHandler).toHaveBeenCalled();
    });

    it('should allow an error interceptor to recover a 401 response', async () => {
      global.fetch = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ message: 'Unauthorized' }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        })
      );

      client.useError((error) => {
        expect(error.status).toBe(401);
        return { recovered: true };
      });

      await expect(client.get('/protected')).resolves.toEqual({ recovered: true });
    });
  });

  // ========== 取消请求 ==========

  describe('Cancellation', () => {
    it('should cancel request via AbortSignal', async () => {
      const controller = new AbortController();

      global.fetch = vi.fn().mockImplementation((_url, init) => {
        return new Promise((_, reject) => {
          init.signal.addEventListener('abort', () => {
            const error = new Error('aborted');
            error.name = 'AbortError';
            reject(error);
          });
        });
      });

      const promise = client.get('/slow', { signal: controller.signal });
      controller.abort();

      await expect(promise).rejects.toMatchObject({ code: 'CANCELED' });
    });
  });
});
