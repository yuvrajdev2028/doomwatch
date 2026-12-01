import {
  Span,
  generateSpanId,
  generateTraceId,
  sanitizeMemcachedCommand
} from '@doomwatch/core';
import { getActiveTraceContext, getActiveSpan } from '../context.js';
import { DoomwatchExporter } from '../exporter.js';

export interface MemcachedPatchOptions {
  serviceName: string;
  exporter: DoomwatchExporter;
  maxStatementBytes?: number;
}

const PATCHED_FLAG = Symbol.for('doomwatch_memcached_patched');

const MEMCACHED_METHODS = [
  'get',
  'getMulti',
  'gets',
  'set',
  'add',
  'replace',
  'append',
  'prepend',
  'cas',
  'del',
  'delete',
  'incr',
  'increment',
  'decr',
  'decrement',
  'touch'
] as const;

/**
 * Instruments a Memcached client class/prototype or instance
 * (supporting both `memcached` callback API and `memjs` promise/callback API).
 */
export function instrumentMemcachedTarget(
  target: any,
  options: MemcachedPatchOptions
): void {
  const proto = target?.prototype || target;
  if (!proto || proto[PATCHED_FLAG]) return;

  let wrappedAny = false;
  for (const methodName of MEMCACHED_METHODS) {
    if (typeof proto[methodName] === 'function') {
      wrapMemcachedMethod(proto, methodName, options);
      wrappedAny = true;
    }
  }

  if (wrappedAny) {
    proto[PATCHED_FLAG] = true;
  }
}

function wrapMemcachedMethod(
  proto: any,
  methodName: string,
  options: MemcachedPatchOptions
): void {
  const original = proto[methodName];
  const { serviceName, exporter, maxStatementBytes = 2048 } = options;
  const runtime = `node-${process.version}`;

  proto[methodName] = function patchedMemcachedMethod(this: any, ...args: any[]) {
    const keyOrKeys = args[0];
    const sanitized = sanitizeMemcachedCommand(methodName, keyOrKeys, maxStatementBytes);

    const activeCtx = getActiveTraceContext();
    const parentSpan = getActiveSpan();
    const traceId = activeCtx?.trace_id || generateTraceId();
    const parentSpanId = parentSpan ? parentSpan.span_id : activeCtx?.span_id || null;
    const childSpanId = generateSpanId();
    const startTime = Date.now();

    let callbackIndex = -1;
    for (let i = args.length - 1; i >= 0; i--) {
      if (typeof args[i] === 'function') {
        callbackIndex = i;
        break;
      }
    }

    const evaluateCacheHit = (result: any): boolean | undefined => {
      const op = sanitized.operation;
      if (op === 'GET' || op === 'GETS') {
        if (result === undefined || result === null || result === false) return false;
        if (typeof result === 'object' && 'value' in result) {
          return result.value !== null && result.value !== undefined;
        }
        return true;
      }
      if (op === 'GETMULTI') {
        return Boolean(result && typeof result === 'object' && Object.keys(result).length > 0);
      }
      return undefined;
    };

    const recordSpan = (durationMs: number, err: any, result?: any) => {
      try {
        const span: Span = {
          trace_id: traceId,
          span_id: childSpanId,
          parent_span_id: parentSpanId,
          service_name: serviceName,
          runtime,
          span_kind: 'CLIENT',
          name: `memcached: ${sanitized.operation}${sanitized.key ? ' ' + sanitized.key : ''}`,
          start_time_unix_ms: startTime,
          end_time_unix_ms: startTime + durationMs,
          duration_ms: Math.max(0, durationMs),
          db: {
            system: 'memcached',
            operation: sanitized.operation,
            collection_or_table: sanitized.key,
            statement: sanitized.statement,
            cache_hit: err ? undefined : evaluateCacheHit(result)
          },
          error: err
            ? {
                name: err.name || 'MemcachedError',
                message: err.message || String(err),
                stack: err.stack
              }
            : null
        };
        exporter.enqueue(span);
      } catch {
        // Fail-open
      }
    };

    if (callbackIndex !== -1) {
      const originalCb = args[callbackIndex];
      args[callbackIndex] = (err: any, data?: any, ...rest: any[]) => {
        recordSpan(Date.now() - startTime, err, data);
        return originalCb(err, data, ...rest);
      };

      try {
        return original.apply(this, args);
      } catch (syncErr) {
        recordSpan(Date.now() - startTime, syncErr);
        throw syncErr;
      }
    }

    let resPromise: any;
    try {
      resPromise = original.apply(this, args);
    } catch (syncErr) {
      recordSpan(Date.now() - startTime, syncErr);
      throw syncErr;
    }

    if (resPromise && typeof resPromise.then === 'function') {
      return resPromise
        .then((res: any) => {
          recordSpan(Date.now() - startTime, null, res);
          return res;
        })
        .catch((err: any) => {
          recordSpan(Date.now() - startTime, err);
          throw err;
        });
    }

    return resPromise;
  };
}
