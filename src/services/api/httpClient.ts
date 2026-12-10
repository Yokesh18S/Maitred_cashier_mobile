export class ApiError extends Error {
  status: number;
  detail: string;
  data: unknown;

  constructor(status: number, message: string, data?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.detail = message;
    this.data = data;
  }
}

export interface HttpClientOptions {
  getBaseUrl: () => string;
  getToken: () => string | null;
  onUnauthorized?: () => void;
  timeoutMs?: number;
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
  baseUrlOverride?: string;
  skipAuth?: boolean;
  timeoutMs?: number;
}

export function normalizeBaseUrl(rawUrl: string): string {
  return rawUrl.trim().replace(/\/+$/, '');
}

function extractErrorMessage(data: unknown, fallbackStatus: number): string {
  if (typeof data === 'string' && data.trim()) {
    return data;
  }
  if (data && typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    if (typeof obj.detail === 'string' && obj.detail.trim()) {
      return obj.detail;
    }
    if (Array.isArray(obj.detail) && obj.detail.length > 0) {
      const first = obj.detail[0] as Record<string, unknown> | undefined;
      if (first && typeof first.msg === 'string') {
        return first.msg;
      }
    }
    if (typeof obj.message === 'string' && obj.message.trim()) {
      return obj.message;
    }
    if (typeof obj.error === 'string' && obj.error.trim()) {
      return obj.error;
    }
  }
  return `Request failed with status ${fallbackStatus}`;
}

export class HttpClient {
  private readonly options: HttpClientOptions;

  constructor(options: HttpClientOptions) {
    this.options = options;
  }

  async request<T>(path: string, reqOpts: RequestOptions = {}): Promise<T> {
    const base = normalizeBaseUrl(reqOpts.baseUrlOverride ?? this.options.getBaseUrl());
    const normalizedPath = path.startsWith('/') ? path : `/${path}`;
    const url = `${base}${normalizedPath}`;

    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...(reqOpts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...reqOpts.headers,
    };

    const token = this.options.getToken();
    if (!reqOpts.skipAuth && token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const controller = new AbortController();
    const timeoutMs = reqOpts.timeoutMs ?? this.options.timeoutMs ?? 15000;
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(url, {
        method: reqOpts.method ?? 'GET',
        headers,
        body: reqOpts.body !== undefined ? JSON.stringify(reqOpts.body) : undefined,
        signal: controller.signal,
      });

      const text = await response.text();
      let parsed: unknown = null;
      if (text) {
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = text;
        }
      }

      if (!response.ok) {
        if (response.status === 401 && !reqOpts.skipAuth && this.options.onUnauthorized) {
          this.options.onUnauthorized();
        }
        throw new ApiError(response.status, extractErrorMessage(parsed, response.status), parsed);
      }

      return parsed as T;
    } catch (error) {
      if (error instanceof ApiError) {
        throw error;
      }
      if (error instanceof Error && error.name === 'AbortError') {
        throw new ApiError(408, 'Request timed out. Please check backend connectivity.');
      }
      const message = error instanceof Error ? error.message : 'Network error';
      throw new ApiError(0, message);
    } finally {
      clearTimeout(timer);
    }
  }
}
