import {
  DatabaseSystem,
  Span,
  generateSpanId,
  generateTraceId,
  sanitizeMongoFilter,
  sanitizeSqlQuery
} from '@doomwatch/core';
import { getActiveTraceContext, getActiveSpan } from '../context.js';
import { DoomwatchExporter } from '../exporter.js';

export interface PrismaPatchOptions {
  serviceName: string;
  exporter: DoomwatchExporter;
  system?: DatabaseSystem;
  maxStatementBytes?: number;
}

const PATCHED_FLAG = Symbol.for('doomwatch_prisma_patched');

/**
 * Instruments a PrismaClient instance (via $use middleware and raw query wrappers,
 * or returning an $extends client if $use is unavailable).
 */
export function instrumentPrismaClient<T = any>(
  prismaClient: T,
  options: PrismaPatchOptions
): T {
  if (!prismaClient || typeof prismaClient !== 'object') return prismaClient;
  const clientAny = prismaClient as any;
  if (clientAny[PATCHED_FLAG]) return prismaClient;
  clientAny[PATCHED_FLAG] = true;

  const {
    serviceName,
    exporter,
    system = 'postgresql',
    maxStatementBytes = 2048
  } = options;
  const runtime = `node-${process.version}`;

  const recordPrismaSpan = (
    operation: string,
    model: string | undefined,
    statement: string,
    startTime: number,
    durationMs: number,
    err: any,
    result?: any
  ) => {
    try {
      const activeCtx = getActiveTraceContext();
      const parentSpan = getActiveSpan();
      const traceId = activeCtx?.trace_id || generateTraceId();
      const parentSpanId = parentSpan ? parentSpan.span_id : activeCtx?.span_id || null;
      const childSpanId = generateSpanId();

      let rowsAffected: number | undefined;
      if (Array.isArray(result)) {
        rowsAffected = result.length;
      } else if (result && typeof result.count === 'number') {
        rowsAffected = result.count;
      } else if (typeof result === 'number') {
        rowsAffected = result;
      }

      const span: Span = {
        trace_id: traceId,
        span_id: childSpanId,
        parent_span_id: parentSpanId,
        service_name: serviceName,
        runtime,
        span_kind: 'CLIENT',
        name: `prisma: ${operation}${model ? ' ' + model : ''}`,
        start_time_unix_ms: startTime,
        end_time_unix_ms: startTime + durationMs,
        duration_ms: Math.max(0, durationMs),
        db: {
          system,
          operation,
          collection_or_table: model,
          statement,
          rows_affected: rowsAffected
        },
        error: err
          ? {
              name: err.name || 'PrismaClientError',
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

  // Wrap raw SQL execution helpers if present
  for (const rawMethod of ['$queryRaw', '$executeRaw', '$queryRawUnsafe', '$executeRawUnsafe']) {
    if (typeof clientAny[rawMethod] === 'function') {
      const origRaw = clientAny[rawMethod];
      clientAny[rawMethod] = async function patchedPrismaRaw(this: any, queryOrStrings: any, ...rest: any[]) {
        const startTime = Date.now();
        let sqlText = '';
        if (typeof queryOrStrings === 'string') {
          sqlText = queryOrStrings;
        } else if (Array.isArray(queryOrStrings)) {
          sqlText = queryOrStrings.join(' ? ');
        } else if (queryOrStrings && typeof queryOrStrings.sql === 'string') {
          sqlText = queryOrStrings.sql;
        }
        const sanitized = sanitizeSqlQuery(sqlText, maxStatementBytes);

        try {
          const res = await origRaw.apply(this, [queryOrStrings, ...rest]);
          recordPrismaSpan(
            sanitized.operation,
            sanitized.table,
            sanitized.statement,
            startTime,
            Date.now() - startTime,
            null,
            res
          );
          return res;
        } catch (err) {
          recordPrismaSpan(
            sanitized.operation,
            sanitized.table,
            sanitized.statement,
            startTime,
            Date.now() - startTime,
            err
          );
          throw err;
        }
      };
    }
  }

  // Prefer $use middleware (mutates client in-place in Prisma v4/v5)
  if (typeof clientAny.$use === 'function') {
    clientAny.$use(async (params: any, next: (p: any) => Promise<any>) => {
      const startTime = Date.now();
      const model = params?.model || 'raw';
      const action = params?.action || 'query';
      const statement = sanitizeMongoFilter(
        { model, action, args: params?.args ?? {} },
        maxStatementBytes
      );

      try {
        const res = await next(params);
        recordPrismaSpan(action, model, statement, startTime, Date.now() - startTime, null, res);
        return res;
      } catch (err) {
        recordPrismaSpan(action, model, statement, startTime, Date.now() - startTime, err);
        throw err;
      }
    });
    return prismaClient;
  }

  // Fallback for Prisma v5+/v6 when $use is removed and $extends is available
  if (typeof clientAny.$extends === 'function') {
    const extended = clientAny.$extends({
      name: 'doomwatch-prisma',
      query: {
        $allModels: {
          async $allOperations({ model, operation, args, query }: any) {
            const startTime = Date.now();
            const statement = sanitizeMongoFilter(
              { model, operation, args: args ?? {} },
              maxStatementBytes
            );
            try {
              const res = await query(args);
              recordPrismaSpan(operation, model, statement, startTime, Date.now() - startTime, null, res);
              return res;
            } catch (err) {
              recordPrismaSpan(operation, model, statement, startTime, Date.now() - startTime, err);
              throw err;
            }
          }
        }
      }
    });
    extended[PATCHED_FLAG] = true;
    return extended;
  }

  return prismaClient;
}
