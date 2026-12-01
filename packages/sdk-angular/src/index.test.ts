import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert';
import { Span, parseTraceparent } from '@doomwatch/core';
import {
  AngularSpanExporter,
  DoomwatchAngularModule,
  DoomwatchAngularSdk,
  DoomwatchHttpInterceptor,
  HttpEventLike,
  HttpHeadersLike,
  HttpRequestLike,
  ObservableLike,
  doomwatchInterceptor,
  provideDoomwatch
} from './index.js';

function createMockHeaders(initial: Record<string, string> = {}): HttpHeadersLike {
  const map = new Map<string, string>(
    Object.entries(initial).map(([k, v]) => [k.toLowerCase(), v])
  );
  return {
    keys: () => Array.from(map.keys()),
    get: (name: string) => map.get(name.toLowerCase()) ?? null,
    has: (name: string) => map.has(name.toLowerCase())
  };
}

function createMockRequest<T = any>(
  method: string,
  url: string,
  body?: T,
  headers: Record<string, string> = {}
): HttpRequestLike<T> {
  const headerMap = { ...headers };
  return {
    method,
    url,
    urlWithParams: url,
    body: body ?? null,
    headers: createMockHeaders(headerMap),
    clone(update: { setHeaders?: Record<string, string> }) {
      const merged = { ...headerMap, ...(update.setHeaders || {}) };
      return createMockRequest(method, url, body, merged);
    }
  };
}

function ofEvent<T>(event: HttpEventLike<T>): ObservableLike<HttpEventLike<T>> {
  return {
    subscribe(observer) {
      observer.next?.(event);
      observer.complete?.();
      return { unsubscribe() {} };
    }
  };
}

function throwHttpError(err: any): ObservableLike<HttpEventLike<any>> {
  return {
    subscribe(observer) {
      observer.error?.(err);
      return { unsubscribe() {} };
    }
  };
}

describe('@doomwatch/angular SDK & HttpInterceptor', () => {
  afterEach(() => {
    DoomwatchAngularSdk.resetInstance();
  });

  it('DoomwatchHttpInterceptor injects W3C headers, redacts payloads, and records CLIENT spans', () => {
    const exportedSpans: Span[] = [];
    const mockExporter = {
      enqueue: (s: Span) => exportedSpans.push(s),
      flush: async () => {},
      stop: () => {}
    } as unknown as AngularSpanExporter;

    const interceptor = new DoomwatchHttpInterceptor({
      serviceName: 'angular-storefront',
      collectorUrl: 'http://localhost:4000',
      exporter: mockExporter
    });

    let forwardedReq: HttpRequestLike<any> | null = null;
    const req = createMockRequest(
      'POST',
      'http://localhost:3001/orders?currency=USD',
      { item: 'Keyboard', password: 'secret-password' },
      { Authorization: 'Bearer super-secret' }
    );

    const obs$ = interceptor.intercept(req, {
      handle(cloned) {
        forwardedReq = cloned;
        return ofEvent({
          type: 4,
          status: 201,
          body: { orderId: 'ord-1', access_token: 'tok-123' },
          headers: createMockHeaders({ 'x-request-id': 'req-1' })
        });
      }
    });

    let receivedStatus = 0;
    obs$.subscribe({
      next(evt) {
        receivedStatus = evt.status ?? 0;
      }
    });

    assert.strictEqual(receivedStatus, 201);
    const capturedReq = forwardedReq as HttpRequestLike<any> | null;
    assert.ok(capturedReq);
    const tp = capturedReq.headers?.get?.('traceparent');
    const tracingId = capturedReq.headers?.get?.('x-tracing-id');
    assert.ok(tp);
    assert.ok(tracingId);
    assert.strictEqual(tracingId!.length, 32);

    const parsed = parseTraceparent(tp!);
    assert.ok(parsed);
    assert.strictEqual(parsed.trace_id, tracingId);

    assert.strictEqual(exportedSpans.length, 1);
    const span = exportedSpans[0];
    assert.strictEqual(span.span_kind, 'CLIENT');
    assert.strictEqual(span.runtime, 'browser-angular');
    assert.strictEqual(span.service_name, 'angular-storefront');
    assert.strictEqual(span.trace_id, tracingId);
    assert.strictEqual(span.name, 'POST /orders');
    assert.strictEqual(span.http?.status_code, 201);
    assert.strictEqual((span.http?.request_body as any)?.password, '[REDACTED]');
    assert.strictEqual((span.http?.response_body as any)?.access_token, '[REDACTED]');
    assert.strictEqual(span.http?.request_headers?.['authorization'], '[REDACTED]');
  });

  it('doomwatchInterceptor correlates user interactions, handles HTTP errors, and skips collector calls', () => {
    const providers = provideDoomwatch({
      serviceName: 'angular-portal',
      collectorUrl: 'http://localhost:4000',
      propagateToUrls: ['localhost:3001']
    });
    assert.strictEqual(providers.length, 2);

    const sdk = DoomwatchAngularSdk.getInstance();
    const exportedSpans: Span[] = [];
    const origEnqueue = sdk.getExporter().enqueue.bind(sdk.getExporter());
    sdk.getExporter().enqueue = (s: Span) => {
      exportedSpans.push(s);
      if (false) origEnqueue(s);
    };

    const interaction = sdk.startUserInteraction('Checkout Click');

    // 1. Call to allowed API URL inherits interaction trace ID and records error
    let capturedTracingId: string | null = null;
    const apiReq = createMockRequest('POST', 'http://localhost:3001/orders');
    doomwatchInterceptor(apiReq, (cloned) => {
      capturedTracingId = cloned.headers?.get?.('x-tracing-id') ?? null;
      return throwHttpError({ status: 503, message: 'Service Unavailable', name: 'HttpErrorResponse' });
    }).subscribe({ error() {} });

    assert.strictEqual(capturedTracingId, interaction.traceId);

    // 2. Call to collector URL is skipped (no trace headers added, no extra span)
    let collectorHeaders: HttpHeadersLike | undefined;
    const collectorReq = createMockRequest('POST', 'http://localhost:4000/v1/traces');
    doomwatchInterceptor(collectorReq, (cloned) => {
      collectorHeaders = cloned.headers;
      return ofEvent({ type: 4, status: 202 });
    }).subscribe({});
    assert.strictEqual(collectorHeaders?.has?.('traceparent'), false);

    // 3. Call to non-matching propagateToUrls is skipped
    let thirdPartyHeaders: HttpHeadersLike | undefined;
    const thirdPartyReq = createMockRequest('GET', 'https://cdn.example.com/logo.png');
    doomwatchInterceptor(thirdPartyReq, (cloned) => {
      thirdPartyHeaders = cloned.headers;
      return ofEvent({ type: 4, status: 200 });
    }).subscribe({});
    assert.strictEqual(thirdPartyHeaders?.has?.('traceparent'), false);

    interaction.end();

    assert.strictEqual(exportedSpans.length, 2);
    const httpErrSpan = exportedSpans[0];
    const uiSpan = exportedSpans[1];
    assert.strictEqual(httpErrSpan.trace_id, interaction.traceId);
    assert.strictEqual(httpErrSpan.http?.status_code, 503);
    assert.strictEqual(httpErrSpan.error?.message, 'Service Unavailable');
    assert.strictEqual(uiSpan.span_kind, 'INTERNAL');
    assert.strictEqual(uiSpan.name, 'UI: Checkout Click');
  });

  it('DoomwatchAngularModule.forRoot registers HTTP_INTERCEPTORS multi-provider', () => {
    const mod = DoomwatchAngularModule.forRoot({
      serviceName: 'ngmodule-app',
      collectorUrl: 'http://localhost:4000'
    });
    assert.strictEqual(mod.ngModule, DoomwatchAngularModule);
    const interceptorProvider = mod.providers.find((p) => p.multi === true);
    assert.ok(interceptorProvider);
    const instance = interceptorProvider!.useFactory!();
    assert.ok(instance instanceof DoomwatchHttpInterceptor);
  });
});
