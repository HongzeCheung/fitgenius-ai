/**
 * HTTP 客户端核心实现
 *
 * 特性:
 * - 请求/响应/错误三种拦截器
 * - 超时控制 (AbortController)
 * - 失败重试 (指数退避)
 * - 取消请求
 * - 自动序列化/反序列化 JSON
 * - URL 查询参数构建
 * - 类型安全
 */

import {
  HttpClientOptions,
  HttpError,
  RequestConfig,
  RequestInterceptor,
  ResponseContext,
  ResponseInterceptor,
  ErrorInterceptor,
} from './types';

const DEFAULT_TIMEOUT = 15000;
const DEFAULT_RETRY_DELAY = (attempt: number) =>
  Math.min(1000 * Math.pow(2, attempt), 30000);

export class HttpClient {
  private baseURL: string;
  private defaultTimeout: number;
  private defaultHeaders: Record<string, string>;

  private requestInterceptors: RequestInterceptor[] = [];
  private responseInterceptors: ResponseInterceptor[] = [];
  private errorInterceptors: ErrorInterceptor[] = [];

  constructor(options: HttpClientOptions) {
    this.baseURL = options.baseURL.replace(/\/$/, '');
    this.defaultTimeout = options.timeout ?? DEFAULT_TIMEOUT;
    this.defaultHeaders = {
      'Content-Type': 'application/json',
      ...options.defaultHeaders,
    };
  }

  // ========== 拦截器注册 ==========

  useRequest(interceptor: RequestInterceptor) {
    this.requestInterceptors.push(interceptor);
    return this;
  }

  useResponse(interceptor: ResponseInterceptor) {
    this.responseInterceptors.push(interceptor);
    return this;
  }

  useError(interceptor: ErrorInterceptor) {
    this.errorInterceptors.push(interceptor);
    return this;
  }

  // ========== HTTP 方法快捷方式 ==========

  get<T = any>(url: string, config?: RequestConfig) {
    return this.request<T>(url, { ...config, method: 'GET' });
  }

  post<T = any>(url: string, body?: any, config?: RequestConfig) {
    return this.request<T>(url, { ...config, method: 'POST', body });
  }

  put<T = any>(url: string, body?: any, config?: RequestConfig) {
    return this.request<T>(url, { ...config, method: 'PUT', body });
  }

  patch<T = any>(url: string, body?: any, config?: RequestConfig) {
    return this.request<T>(url, { ...config, method: 'PATCH', body });
  }

  delete<T = any>(url: string, config?: RequestConfig) {
    return this.request<T>(url, { ...config, method: 'DELETE' });
  }

  // ========== 核心请求方法 ==========

  async request<T = any>(url: string, config: RequestConfig = {}): Promise<T> {
    const retries = config.retries ?? 0;
    const retryDelay = config.retryDelay ?? DEFAULT_RETRY_DELAY;
    let lastError: HttpError | null = null;

    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        return await this.executeRequest<T>(url, config);
      } catch (error) {
        lastError = error as HttpError;

        // 用户主动取消 -> 立即抛出
        if (lastError.isCanceled) throw lastError;

        // 4xx 客户端错误不重试，但仍需经过错误拦截器（例如 401 自动续签）
        if (lastError.isClientError) return this.handleError<T>(lastError);

        // 还有重试机会
        if (attempt < retries) {
          await this.sleep(retryDelay(attempt));
          continue;
        }
      }
    }

    // 重试耗尽,走错误拦截器
    return this.handleError<T>(lastError!);
  }

  // ========== 内部实现 ==========

  private async executeRequest<T>(
    url: string,
    config: RequestConfig
  ): Promise<T> {
    // 1. 构建完整 URL
    const fullUrl = this.buildUrl(url, config.params);

    // 2. 应用请求拦截器
    let finalConfig: RequestConfig = { ...config, _requestUrl: url };
    for (const interceptor of this.requestInterceptors) {
      finalConfig = await interceptor(finalConfig, fullUrl);
    }

    // 3. 准备 fetch 选项
    const { signal, controller } = this.createAbortSignal(
      finalConfig.signal,
      finalConfig.timeout ?? this.defaultTimeout
    );

    const fetchInit: RequestInit = {
      ...finalConfig,
      method: finalConfig.method ?? 'GET',
      headers: this.mergeHeaders(finalConfig.headers),
      body: this.serializeBody(finalConfig.body),
      signal,
    };

    // 4. 发送请求
    let response: Response;
    try {
      response = await fetch(fullUrl, fetchInit);
    } catch (error: any) {
      controller?.cleanup();
      throw this.normalizeError(error, finalConfig);
    }
    controller?.cleanup();

    // 5. 解析响应
    const data = await this.parseResponse<T>(response, finalConfig);

    // 6. 检查 HTTP 状态
    if (!response.ok) {
      throw new HttpError(
        this.extractErrorMessage(data) || `HTTP ${response.status}`,
        'HTTP_ERROR',
        response.status,
        data,
        finalConfig
      );
    }

    // 7. 应用响应拦截器
    let context: ResponseContext<T> = {
      data,
      status: response.status,
      headers: response.headers,
      url: fullUrl,
      config: finalConfig,
    };
    for (const interceptor of this.responseInterceptors) {
      context = await interceptor(context);
    }

    return context.data;
  }

  private async handleError<T>(error: HttpError): Promise<T> {
    for (const interceptor of this.errorInterceptors) {
      // 返回非 undefined 表示请求已恢复；返回 undefined 可交给下一个拦截器。
      const recovered = await interceptor(error);
      if (recovered !== undefined) return recovered as T;
    }
    throw error;
  }

  private buildUrl(
    url: string,
    params?: RequestConfig['params']
  ): string {
    const fullUrl = url.startsWith('http')
      ? url
      : `${this.baseURL}${url.startsWith('/') ? url : `/${url}`}`;

    if (!params) return fullUrl;

    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null) {
        search.append(key, String(value));
      }
    }

    const query = search.toString();
    if (!query) return fullUrl;

    return fullUrl.includes('?')
      ? `${fullUrl}&${query}`
      : `${fullUrl}?${query}`;
  }

  private mergeHeaders(
    headers?: HeadersInit
  ): Record<string, string> {
    const merged: Record<string, string> = { ...this.defaultHeaders };
    if (!headers) return merged;

    if (headers instanceof Headers) {
      headers.forEach((value, key) => {
        merged[key] = value;
      });
    } else if (Array.isArray(headers)) {
      headers.forEach(([key, value]) => {
        if (key && value !== undefined) merged[key] = value;
      });
    } else {
      Object.assign(merged, headers);
    }
    return merged;
  }

  private serializeBody(body: any): BodyInit | null | undefined {
    if (body === undefined || body === null) return undefined;
    // FormData / Blob / URLSearchParams 直接传递
    if (
      body instanceof FormData ||
      body instanceof Blob ||
      body instanceof URLSearchParams ||
      body instanceof ArrayBuffer ||
      typeof body === 'string'
    ) {
      return body as BodyInit;
    }
    return JSON.stringify(body);
  }

  private async parseResponse<T>(
    response: Response,
    config: RequestConfig
  ): Promise<T> {
    // 204 No Content 或空响应
    if (response.status === 204) return undefined as T;

    const contentType = response.headers.get('content-type') || '';

    try {
      if (contentType.includes('application/json')) {
        const text = await response.text();
        return text ? JSON.parse(text) : (undefined as T);
      }
      // 非 JSON 响应原样返回文本
      return (await response.text()) as unknown as T;
    } catch (error: any) {
      throw new HttpError(
        '响应解析失败',
        'PARSE_ERROR',
        response.status,
        undefined,
        config
      );
    }
  }

  private extractErrorMessage(data: any): string | undefined {
    if (!data) return undefined;
    if (typeof data === 'string') return data;
    if (typeof data === 'object') {
      return data.message || data.error || data.msg;
    }
    return undefined;
  }

  private createAbortSignal(
    externalSignal: AbortSignal | undefined,
    timeout: number
  ): { signal: AbortSignal; controller?: { cleanup: () => void } } {
    const controller = new AbortController();
    let timeoutId: ReturnType<typeof setTimeout> | undefined;

    if (timeout > 0) {
      timeoutId = setTimeout(() => {
        controller.abort(new DOMException('Timeout', 'TimeoutError'));
      }, timeout);
    }

    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort(externalSignal.reason);
      } else {
        externalSignal.addEventListener(
          'abort',
          () => controller.abort(externalSignal.reason),
          { once: true }
        );
      }
    }

    return {
      signal: controller.signal,
      controller: {
        cleanup: () => {
          if (timeoutId) clearTimeout(timeoutId);
        },
      },
    };
  }

  private normalizeError(error: any, config: RequestConfig): HttpError {
    if (error instanceof HttpError) return error;

    if (error?.name === 'AbortError' || error?.name === 'TimeoutError') {
      // 区分超时和用户取消
      if (error?.message === 'Timeout' || error?.name === 'TimeoutError') {
        return new HttpError('请求超时', 'TIMEOUT', undefined, undefined, config);
      }
      return new HttpError('请求已取消', 'CANCELED', undefined, undefined, config);
    }

    if (error instanceof TypeError) {
      return new HttpError(
        '网络连接失败,请检查网络',
        'NETWORK_ERROR',
        undefined,
        undefined,
        config
      );
    }

    return new HttpError(
      error?.message || '未知错误',
      'UNKNOWN',
      undefined,
      undefined,
      config
    );
  }

  private sleep(ms: number) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
