import {
  Span,
  TraceContext,
  extractOrGenerateTraceContext,
  formatTraceparent,
  redactHeaders,
  sanitizePayload
} from '@doomwatch/core';
import { getActiveTraceContext, runInTraceContext } from './context.js';
import { DoomwatchExporter } from './exporter.js';

export interface MiddlewareOptions {
  serviceName: string;
  exporter: DoomwatchExporter;
  maxBodyBytes?: number;
  redactedKeys?: string[];
}

export interface FastifyRequestLike {
  method?: string;
  url?: string;
  raw?: { url?: string };
  routerPath?: string;
  routeOptions?: { url?: string };
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
  [key: symbol]: any;
}

export interface FastifyReplyLike {
  statusCode: number;
  header?: (key: string, value: string) => any;
  getHeaders?: () => Record<string, unknown>;
  raw?: { setHeader?: (key: string, value: string) => void };
}

export interface FastifyInstanceLike {
  addHook: (name: string, hook: (...args: any[]) => any) => any;
}

export interface FastifyPluginAsyncLike {
  (fastify: FastifyInstanceLike, opts?: Partial<MiddlewareOptions>): Promise<void>;
  [key: symbol]: any;
}

type FastifyPluginFn = (
  fastify: FastifyInstanceLike,
  opts?: Partial<MiddlewareOptions>
) => Promise<void>;

const FASTIFY_STATE_SYMBOL = Symbol.for('doomwatch.fastify.state');

interface FastifyRequestState {
  traceCtx: TraceContext;
  span: Span;
  startTime: number;
  finalized: boolean;
}

function initializeServerSpan(
  method: string,
  rawUrl: string,
  route: string,
  headers: Record<string, string | string[] | undefined>,
  serviceName: string
): { traceCtx: TraceContext; span: Span; startTime: number } {
  const startTime = Date.now();
  const traceCtx = extractOrGenerateTraceContext(headers);
  const upperMethod = (method || 'GET').toUpperCase();

  const span: Span = {
    trace_id: traceCtx.trace_id,
    span_id: traceCtx.span_id,
    parent_span_id: traceCtx.parent_span_id,
    service_name: serviceName,
    runtime: `node-${process.version}`,
    span_kind: 'SERVER',
    name: `${upperMethod} ${route}`,
    start_time_unix_ms: startTime,
    end_time_unix_ms: 0,
    duration_ms: 0,
    http: {
      method: upperMethod,
      url: rawUrl,
      route,
      request_headers: redactHeaders(headers)
    }
  };

  return { traceCtx, span, startTime };
}

function parseBodyForSanitization(raw: unknown): unknown {
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw);
    } catch {
      return raw;
    }
  }
  if (Buffer.isBuffer(raw)) {
    const str = raw.toString('utf8');
    try {
      return JSON.parse(str);
    } catch {
      return str;
    }
  }
  return raw;
}

/**
 * Express / Connect / HTTP Middleware for automatic incoming request tracing.
 * Captures request & response headers, bodies, latencies, and maintains ambient trace context.
 */
export function createDoomwatchMiddleware(options: MiddlewareOptions) {
  const { serviceName, exporter, maxBodyBytes = 4096, redactedKeys } = options;

  return function doomwatchMiddleware(
    req: any,
    res: any,
    next?: (err?: any) => void
  ): void {
    const headers = (req.headers || {}) as Record<string, string | string[] | undefined>;
    const rawUrl = req.originalUrl || req.url || '/';
    const cleanRoute = rawUrl.split('?')[0];

    const { traceCtx, span, startTime } = initializeServerSpan(
      req.method || 'GET',
      rawUrl,
      cleanRoute,
      headers,
      serviceName
    );

    // Attach trace headers to outgoing response so caller receives correlation ID
    res.setHeader('x-tracing-id', traceCtx.trace_id);
    res.setHeader('traceparent', formatTraceparent(traceCtx.trace_id, traceCtx.span_id));

    // Capture response payload and lifecycle hooks
    const originalWrite = res.write;
    const originalEnd = res.end;
    const responseChunks: Buffer[] = [];
    let responseBytes = 0;

    res.write = function (chunk: any, ...args: any[]): boolean {
      if (chunk && responseBytes < maxBodyBytes) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        responseChunks.push(buf);
        responseBytes += buf.length;
      }
      return originalWrite.apply(res, [chunk, ...args] as any);
    };

    res.end = function (chunk?: any, ...args: any[]): any {
      if (chunk && responseBytes < maxBodyBytes) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        responseChunks.push(buf);
        responseBytes += buf.length;
      }

      const endTime = Date.now();
      span.end_time_unix_ms = endTime;
      span.duration_ms = Math.max(0, endTime - startTime);

      if (span.http) {
        span.http.status_code = res.statusCode;
        span.http.response_headers = redactHeaders(
          typeof res.getHeaders === 'function' ? (res.getHeaders() as any) : undefined
        );

        if (req.body) {
          span.http.request_body = sanitizePayload(req.body, maxBodyBytes, redactedKeys);
        }

        if (responseChunks.length > 0) {
          const rawResponse = Buffer.concat(responseChunks).toString('utf8');
          span.http.response_body = sanitizePayload(
            parseBodyForSanitization(rawResponse),
            maxBodyBytes,
            redactedKeys
          );
        }
      }

      if (res.statusCode >= 500 && !span.error) {
        span.error = {
          name: 'HttpError',
          message: `Request failed with HTTP status ${res.statusCode}`
        };
      }

      exporter.enqueue(span);

      return originalEnd.apply(res, [chunk, ...args] as any);
    };

    runInTraceContext(traceCtx, span, () => {
      if (typeof next === 'function') {
        next();
      }
    });
  };
}

/**
 * Native Fastify plugin for automatic incoming request tracing and ambient context propagation.
 * Register globally via `await fastify.register(Doomwatch.fastifyPlugin())` or
 * `await fastify.register(createDoomwatchFastifyPlugin({ serviceName, exporter }))`.
 */
export function createDoomwatchFastifyPlugin(options: MiddlewareOptions): FastifyPluginAsyncLike {
  const pluginFn: FastifyPluginFn = async function doomwatchFastifyPlugin(
    fastify: FastifyInstanceLike,
    pluginOpts?: Partial<MiddlewareOptions>
  ): Promise<void> {
    const serviceName = pluginOpts?.serviceName || options.serviceName;
    const exporter = pluginOpts?.exporter || options.exporter;
    const maxBodyBytes = pluginOpts?.maxBodyBytes ?? options.maxBodyBytes ?? 4096;
    const redactedKeys = pluginOpts?.redactedKeys ?? options.redactedKeys;

    fastify.addHook(
      'onRequest',
      (request: FastifyRequestLike, reply: FastifyReplyLike, done: (err?: Error) => void) => {
        const headers = (request.headers || {}) as Record<string, string | string[] | undefined>;
        const rawUrl = request.url || request.raw?.url || '/';
        const cleanRoute =
          request.routeOptions?.url || request.routerPath || rawUrl.split('?')[0] || '/';

        const { traceCtx, span, startTime } = initializeServerSpan(
          request.method || 'GET',
          rawUrl,
          cleanRoute,
          headers,
          serviceName
        );

        const tpHeader = formatTraceparent(traceCtx.trace_id, traceCtx.span_id);
        if (typeof reply.header === 'function') {
          reply.header('x-tracing-id', traceCtx.trace_id);
          reply.header('traceparent', tpHeader);
        } else if (reply.raw && typeof reply.raw.setHeader === 'function') {
          reply.raw.setHeader('x-tracing-id', traceCtx.trace_id);
          reply.raw.setHeader('traceparent', tpHeader);
        }

        request[FASTIFY_STATE_SYMBOL] = {
          traceCtx,
          span,
          startTime,
          finalized: false
        } satisfies FastifyRequestState;

        runInTraceContext(traceCtx, span, () => done());
      }
    );

    fastify.addHook(
      'preHandler',
      (request: FastifyRequestLike, _reply: FastifyReplyLike, done: (err?: Error) => void) => {
        const state: FastifyRequestState | undefined = request[FASTIFY_STATE_SYMBOL];
        if (!state) {
          done();
          return;
        }
        // Ensure route template is enriched once route matching completes
        const matchedRoute = request.routeOptions?.url || request.routerPath;
        if (matchedRoute && state.span.http) {
          state.span.http.route = matchedRoute;
          state.span.name = `${state.span.http.method} ${matchedRoute}`;
        }
        if (request.body !== undefined && state.span.http) {
          state.span.http.request_body = sanitizePayload(request.body, maxBodyBytes, redactedKeys);
        }
        if (!getActiveTraceContext()) {
          runInTraceContext(state.traceCtx, state.span, () => done());
          return;
        }
        done();
      }
    );

    fastify.addHook(
      'onSend',
      (
        request: FastifyRequestLike,
        _reply: FastifyReplyLike,
        payload: unknown,
        done: (err: Error | null, payload?: unknown) => void
      ) => {
        const state: FastifyRequestState | undefined = request[FASTIFY_STATE_SYMBOL];
        if (state && state.span.http) {
          if (request.body !== undefined && state.span.http.request_body === undefined) {
            state.span.http.request_body = sanitizePayload(
              request.body,
              maxBodyBytes,
              redactedKeys
            );
          }
          if (payload !== undefined && payload !== null) {
            state.span.http.response_body = sanitizePayload(
              parseBodyForSanitization(payload),
              maxBodyBytes,
              redactedKeys
            );
          }
        }
        done(null, payload);
      }
    );

    fastify.addHook(
      'onError',
      (
        request: FastifyRequestLike,
        _reply: FastifyReplyLike,
        error: Error,
        done: () => void
      ) => {
        const state: FastifyRequestState | undefined = request[FASTIFY_STATE_SYMBOL];
        if (state && error) {
          state.span.error = {
            name: error.name || 'Error',
            message: error.message,
            stack: error.stack
          };
        }
        done();
      }
    );

    fastify.addHook(
      'onResponse',
      (request: FastifyRequestLike, reply: FastifyReplyLike, done: () => void) => {
        const state: FastifyRequestState | undefined = request[FASTIFY_STATE_SYMBOL];
        if (state && !state.finalized) {
          state.finalized = true;
          const endTime = Date.now();
          state.span.end_time_unix_ms = endTime;
          state.span.duration_ms = Math.max(0, endTime - state.startTime);

          if (state.span.http) {
            state.span.http.status_code = reply.statusCode;
            state.span.http.response_headers = redactHeaders(
              typeof reply.getHeaders === 'function' ? (reply.getHeaders() as any) : undefined
            );
          }

          if (reply.statusCode >= 500 && !state.span.error) {
            state.span.error = {
              name: 'HttpError',
              message: `Request failed with HTTP status ${reply.statusCode}`
            };
          }

          exporter.enqueue(state.span);
        }
        done();
      }
    );
  };

  // Skip Fastify encapsulation so hooks apply globally across all routes (fastify-plugin convention)
  return Object.assign(pluginFn, {
    [Symbol.for('skip-override')]: true,
    [Symbol.for('fastify.display-name')]: 'doomwatch-fastify-plugin'
  });
}
