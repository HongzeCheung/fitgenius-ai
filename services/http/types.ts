/**
 * HTTP 客户端类型定义
 */

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';

export interface RequestConfig extends Omit<RequestInit, 'body'> {
  /** 请求超时时间(ms),默认 15000 */
  timeout?: number;
  /** 失败重试次数,默认 0 */
  retries?: number;
  /** 重试延迟函数(ms) */
  retryDelay?: (attempt: number) => number;
  /** 是否跳过 token 注入 */
  skipAuth?: boolean;
  /** 是否跳过全局错误处理 */
  skipErrorHandler?: boolean;
  /** 是否跳过 401 自动续签（登录、续签、登出接口使用） */
  skipAuthRefresh?: boolean;
  /** @internal 此请求是否已经执行过一次续签重放 */
  _authRetry?: boolean;
  /** @internal HttpClient 保存的原始请求地址 */
  _requestUrl?: string;
  /** URL 查询参数 */
  params?: Record<string, string | number | boolean | undefined>;
  /** 请求体 (会自动序列化) */
  body?: any;
  /** 取消信号 */
  signal?: AbortSignal;
}

export interface ResponseContext<T = any> {
  data: T;
  status: number;
  headers: Headers;
  url: string;
  config: RequestConfig;
}

/** 请求拦截器: 可修改 config 或抛错中断请求 */
export type RequestInterceptor = (
  config: RequestConfig,
  url: string
) => RequestConfig | Promise<RequestConfig>;

/** 响应拦截器: 可修改 response 或抛错触发错误处理 */
export type ResponseInterceptor = <T>(
  context: ResponseContext<T>
) => ResponseContext<T> | Promise<ResponseContext<T>>;

/** 错误拦截器: 处理请求过程中的所有错误 */
/** 错误拦截器可抛出错误、返回恢复数据，或返回 undefined 交给下一个拦截器 */
export type ErrorInterceptor = (error: HttpError) => unknown | Promise<unknown>;

export interface HttpClientOptions {
  baseURL: string;
  timeout?: number;
  defaultHeaders?: Record<string, string>;
}

/**
 * HTTP 错误类
 * 区分网络错误、超时、业务错误
 */
export class HttpError extends Error {
  constructor(
    public override message: string,
    public code: HttpErrorCode,
    public status?: number,
    public data?: any,
    public config?: RequestConfig
  ) {
    super(message);
    this.name = 'HttpError';
  }

  /** 是否是网络错误 */
  get isNetworkError() {
    return this.code === 'NETWORK_ERROR';
  }

  /** 是否是超时错误 */
  get isTimeout() {
    return this.code === 'TIMEOUT';
  }

  /** 是否是取消错误 */
  get isCanceled() {
    return this.code === 'CANCELED';
  }

  /** 是否是 4xx 客户端错误(不应重试) */
  get isClientError() {
    return this.status !== undefined && this.status >= 400 && this.status < 500;
  }

  /** 是否是 5xx 服务端错误(可重试) */
  get isServerError() {
    return this.status !== undefined && this.status >= 500;
  }
}

export type HttpErrorCode =
  | 'NETWORK_ERROR' // 网络连接错误
  | 'TIMEOUT' // 请求超时
  | 'CANCELED' // 用户主动取消
  | 'HTTP_ERROR' // HTTP 状态码错误 (4xx/5xx)
  | 'PARSE_ERROR' // 响应解析失败
  | 'UNKNOWN'; // 未知错误
