import {
  Span,
  formatTraceparent,
  generateSpanId,
  generateTraceId,
  redactHeaders,
  sanitizePayload
} from '@doomwatch/core';
import { AngularSpanExporter } from './exporter.js';
import { DoomwatchAngularConfig, DoomwatchAngularSdk } from './sdk.js';

export interface HttpHeadersLike {
  keys?: () => string[];
  get?: (name: string) => string | null;
  has?: (name: string) => boolean;
}

export interface HttpRequestLike<T = any> {
  url: string;
  urlWithParams?: string;
  method: string;
  body?: T | null;
  headers?: HttpHeadersLike;
  clone(update: { setHeaders?: Record<string, string> }): HttpRequestLike<T>;
}

export interface HttpEventLike<T = any> {
  type?: number;
  status?: number;
  body?: T | null;
  headers?: HttpHeadersLike;
}

export interface ObserverLike<T> {
  next?: (value: T) => void;
  error?: (err: any) => void;
  complete?: () => void;
}

export interface SubscriptionLike {
  unsubscribe(): void;
}

export interface ObservableLike<T> {
  subscribe(observer: ObserverLike<T>): SubscriptionLike;
}

export interface HttpHandlerLike {
  handle(req: HttpRequestLike<any>): ObservableLike<HttpEventLike<any>>;
}

export type HttpHandlerFnLike = (req: HttpRequestLike<any>) => ObservableLike<HttpEventLike<any>>;

export interface HttpInterceptorLike {
  intercept(req: HttpRequestLike<any>, next: HttpHandlerLike): ObservableLike<HttpEventLike<any>>;
}

export type HttpInterceptorFnLike = (
  req: HttpRequestLike<any>,
  next: HttpHandlerFnLike
) => ObservableLike<HttpEventLike<any>>;

function shouldPropagate(url: string, propagateToUrls?: (string | RegExp)[]): boolean {
  if (!propagateToUrls || propagateToUrls.length === 0) {
    return true;
  }
  return propagateToUrls.some((pattern) =>
    typeof pattern === 'string' ? url.includes(pattern) : pattern.test(url)
  );
}

function isCollectorUrl(url: string, collectorUrl: string): boolean {
  if (!url) return true;
  if (url.includes('/v1/traces') || url.includes('/v1/telemetry')) {
    return true;
  }
  try {
    const base = typeof window !== 'undefined' && window.location?.href ? window.location.href : 'http://localhost';
    const collectorOrigin = new URL(collectorUrl, base).origin;
    return url.includes(collectorOrigin);
  } catch {
    return false;
  }
}

function extractHeadersMap(headers?: HttpHeadersLike): Record<string, string> | undefined {
  if (!headers || typeof headers.keys !== 'function' || typeof headers.get !== 'function') {
    return undefined;
  }
  const map: Record<string, string> = {};
  for (const key of headers.keys()) {
    const val = headers.get(key);
    if (val !== null && val !== undefined) {
      map[key] = val;
    }
  }
  return Object.keys(map).length > 0 ? map : undefined;
}

function parseUrlPath(rawUrl: string): string {
  try {
    const base = typeof window !== 'undefined' && window.location?.href ? window.location.href : 'http://localhost';
    return new URL(rawUrl, base).pathname || '/';
  } catch {
    return rawUrl.split('?')[0] || '/';
  }
}

function resolveOptions(override?: Partial<DoomwatchAngularConfig> & { exporter?: AngularSpanExporter }): {
  serviceName: string;
  collectorUrl: string;
  exporter: AngularSpanExporter;
  propagateToUrls?: (string | RegExp)[];
  maxBodyBytes: number;
  redactedKeys?: string[];
  getActiveTraceId: () => string | null;
} | null {
  const sdk = DoomwatchAngularSdk.hasInstance() ? DoomwatchAngularSdk.getInstance() : null;
  if (!sdk && (!override?.collectorUrl || !override?.exporter)) {
    return null;
  }
  const cfg = sdk?.getConfig();
  return {
    serviceName: override?.serviceName || cfg?.serviceName || 'angular-app',
    collectorUrl: override?.collectorUrl || cfg?.collectorUrl || 'http://localhost:4000',
    exporter: override?.exporter || sdk!.getExporter(),
    propagateToUrls: override?.propagateToUrls ?? cfg?.propagateToUrls,
    maxBodyBytes: override?.maxBodyBytes ?? cfg?.maxBodyBytes ?? 4096,
    redactedKeys: override?.redactedKeys ?? cfg?.redactedKeys,
    getActiveTraceId: () => sdk?.getActiveTraceId() ?? null
  };
}

function executeTracedHttpCall(
  req: HttpRequestLike<any>,
  forward: (cloned: HttpRequestLike<any>) => ObservableLike<HttpEventLike<any>>,
  override?: Partial<DoomwatchAngularConfig> & { exporter?: AngularSpanExporter }
): ObservableLike<HttpEventLike<any>> {
  const opts = resolveOptions(override);
  if (!opts) {
    return forward(req);
  }

  const rawUrl = req.urlWithParams || req.url;
  if (isCollectorUrl(rawUrl, opts.collectorUrl) || !shouldPropagate(rawUrl, opts.propagateToUrls)) {
    return forward(req);
  }

  const traceId = opts.getActiveTraceId() || generateTraceId();
  const spanId = generateSpanId();
  const tpHeader = formatTraceparent(traceId, spanId);
  const method = (req.method || 'GET').toUpperCase();
  const path = parseUrlPath(rawUrl);

  const clonedReq = req.clone({
    setHeaders: {
      traceparent: tpHeader,
      'x-tracing-id': traceId
    }
  });

  const startTime = Date.now();
  const reqHeaders = extractHeadersMap(clonedReq.headers);
  const span: Span = {
    trace_id: traceId,
    span_id: spanId,
    parent_span_id: null,
    service_name: opts.serviceName,
    runtime: 'browser-angular',
    span_kind: 'CLIENT',
    name: `${method} ${path}`,
    start_time_unix_ms: startTime,
    end_time_unix_ms: 0,
    duration_ms: 0,
    http: {
      method,
      url: rawUrl,
      route: path,
      request_headers: reqHeaders ? redactHeaders(reqHeaders) : undefined,
      request_body:
        clonedReq.body !== undefined && clonedReq.body !== null
          ? sanitizePayload(clonedReq.body, opts.maxBodyBytes, opts.redactedKeys)
          : undefined
    }
  };

  const source$ = forward(clonedReq);

  return {
    subscribe(observer: ObserverLike<HttpEventLike<any>>): SubscriptionLike {
      let finalized = false;

      const finalize = (statusCode?: number, responseBody?: unknown, responseHeaders?: HttpHeadersLike, err?: any) => {
        if (finalized) return;
        finalized = true;

        const endTime = Date.now();
        span.end_time_unix_ms = endTime;
        span.duration_ms = Math.max(0, endTime - startTime);

        if (span.http) {
          if (statusCode !== undefined) {
            span.http.status_code = statusCode;
          }
          const respHeaderMap = extractHeadersMap(responseHeaders);
          if (respHeaderMap) {
            span.http.response_headers = redactHeaders(respHeaderMap);
          }
          if (responseBody !== undefined && responseBody !== null) {
            span.http.response_body = sanitizePayload(responseBody, opts.maxBodyBytes, opts.redactedKeys);
          }
        }

        if (err) {
          span.error = {
            name: err.name || 'HttpErrorResponse',
            message: err.message || `Frontend request failed with status ${statusCode ?? 'unknown'}`,
            stack: err.stack
          };
        } else if (statusCode !== undefined && statusCode >= 400) {
          span.error = {
            name: 'HttpError',
            message: `Frontend request failed with status ${statusCode}`
          };
        }

        opts.exporter.enqueue(span);
      };

      const sub = source$.subscribe({
        next(event: HttpEventLike<any>) {
          // Angular HttpEventType.Response === 4 (or duck-typed response with numeric status)
          if (event && (event.type === 4 || (event.type === undefined && typeof event.status === 'number'))) {
            finalize(event.status, event.body, event.headers);
          }
          observer.next?.(event);
        },
        error(err: any) {
          const status = typeof err?.status === 'number' ? err.status : undefined;
          finalize(status, err?.error, err?.headers, err);
          observer.error?.(err);
        },
        complete() {
          if (!finalized) {
            finalize();
          }
          observer.complete?.();
        }
      });

      return {
        unsubscribe() {
          sub.unsubscribe();
        }
      };
    }
  };
}

/**
 * Angular class-based HttpInterceptor for NgModule / HTTP_INTERCEPTORS registration.
 */
export class DoomwatchHttpInterceptor implements HttpInterceptorLike {
  private readonly override?: Partial<DoomwatchAngularConfig> & { exporter?: AngularSpanExporter };

  constructor(config?: Partial<DoomwatchAngularConfig> & { exporter?: AngularSpanExporter }) {
    this.override = config;
  }

  intercept(req: HttpRequestLike<any>, next: HttpHandlerLike): ObservableLike<HttpEventLike<any>> {
    return executeTracedHttpCall(req, (cloned) => next.handle(cloned), this.override);
  }
}

/**
 * Creates a standalone functional Angular HttpInterceptorFn.
 */
export function createDoomwatchInterceptor(
  config?: Partial<DoomwatchAngularConfig> & { exporter?: AngularSpanExporter }
): HttpInterceptorFnLike {
  return (req: HttpRequestLike<any>, next: HttpHandlerFnLike) =>
    executeTracedHttpCall(req, next, config);
}

/**
 * Default functional HttpInterceptorFn for Angular `withInterceptors([doomwatchInterceptor])`.
 */
export const doomwatchInterceptor: HttpInterceptorFnLike = createDoomwatchInterceptor();
