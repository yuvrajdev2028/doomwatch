import {
  Span,
  generateSpanId,
  generateTraceId,
  sanitizeSqlQuery
} from '@doomwatch/core';
import { getActiveTraceContext, getActiveSpan } from '../context.js';
import { DoomwatchExporter } from '../exporter.js';

export interface MysqlPatchOptions {
  serviceName: string;
  exporter: DoomwatchExporter;
  maxStatementBytes?: number;
}

const PATCHED_FLAG = Symbol.for('doomwatch_mysql_patched');

/**
 * Instruments a MySQL (mysql2) Connection, Pool, or instance by wrapping query() and execute().
 */
export function instrumentMysqlTarget(
  target: any,
  options: MysqlPatchOptions
): void {
  const proto = target?.prototype || target;
  if (!proto || proto[PATCHED_FLAG]) return;

  let wrappedAny = false;
  if (typeof proto.query === 'function') {
    wrapMethod(proto, 'query', options);
    wrappedAny = true;
  }
  if (typeof proto.execute === 'function') {
    wrapMethod(proto, 'execute', options);
    wrappedAny = true;
  }

  if (wrappedAny) {
    proto[PATCHED_FLAG] = true;
  }
}

function wrapMethod(proto: any, methodName: 'query' | 'execute', options: MysqlPatchOptions): void {
  const originalMethod = proto[methodName];
  const { serviceName, exporter, maxStatementBytes = 2048 } = options;
  const runtime = `node-${process.version}`;

  proto[methodName] = function patchedMysqlMethod(this: any, ...args: any[]) {
    let sqlText = '';
    if (typeof args[0] === 'string') {
      sqlText = args[0];
    } else if (typeof args[0] === 'object' && args[0] !== null) {
      sqlText = args[0].sql || args[0].text || '';
    }

    let callbackIndex = -1;
    for (let i = args.length - 1; i >= 1; i--) {
      if (typeof args[i] === 'function') {
        callbackIndex = i;
        break;
      }
    }

    const activeCtx = getActiveTraceContext();
    const parentSpan = getActiveSpan();
    const traceId = activeCtx?.trace_id || generateTraceId();
    const parentSpanId = parentSpan ? parentSpan.span_id : activeCtx?.span_id || null;
    const childSpanId = generateSpanId();
    const startTime = Date.now();

    const sanitized = sanitizeSqlQuery(sqlText, maxStatementBytes);

    const extractRowsAffected = (res: any): number | undefined => {
      if (!res) return undefined;
      const packet = Array.isArray(res) ? res[0] : res;
      if (packet && typeof packet.affectedRows === 'number') {
        return packet.affectedRows;
      }
      if (Array.isArray(packet)) {
        return packet.length;
      }
      return undefined;
    };

    const recordSpan = (durationMs: number, err: any, res?: any) => {
      try {
        const span: Span = {
          trace_id: traceId,
          span_id: childSpanId,
          parent_span_id: parentSpanId,
          service_name: serviceName,
          runtime,
          span_kind: 'CLIENT',
          name: `mysql: ${sanitized.operation}${sanitized.table ? ' ' + sanitized.table : ''}`,
          start_time_unix_ms: startTime,
          end_time_unix_ms: startTime + durationMs,
          duration_ms: Math.max(0, durationMs),
          db: {
            system: 'mysql',
            operation: sanitized.operation,
            collection_or_table: sanitized.table,
            statement: sanitized.statement,
            rows_affected: extractRowsAffected(res)
          },
          error: err
            ? {
                name: err.name || 'MysqlError',
                message: err.message || String(err),
                stack: err.stack
              }
            : null
        };
        exporter.enqueue(span);
      } catch {
        // Fail-open: never break host query execution
      }
    };

    if (callbackIndex !== -1) {
      const originalCb = args[callbackIndex];
      args[callbackIndex] = (err: any, results?: any, fields?: any) => {
        recordSpan(Date.now() - startTime, err, results);
        return originalCb(err, results, fields);
      };

      try {
        return originalMethod.apply(this, args);
      } catch (syncErr) {
        recordSpan(Date.now() - startTime, syncErr);
        throw syncErr;
      }
    }

    let resultPromise: any;
    try {
      resultPromise = originalMethod.apply(this, args);
    } catch (syncErr) {
      recordSpan(Date.now() - startTime, syncErr);
      throw syncErr;
    }

    if (resultPromise && typeof resultPromise.then === 'function') {
      return resultPromise
        .then((res: any) => {
          recordSpan(Date.now() - startTime, null, res);
          return res;
        })
        .catch((err: any) => {
          recordSpan(Date.now() - startTime, err);
          throw err;
        });
    }

    return resultPromise;
  };
}
