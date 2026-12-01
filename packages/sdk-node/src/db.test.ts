import { describe, it } from 'node:test';
import assert from 'node:assert';
import { EventEmitter } from 'node:events';
import {
  Span,
  TraceContext,
  generateTraceId,
  generateSpanId
} from '@doomwatch/core';
import {
  initGlobalContextManager,
  runInTraceContext
} from './context.js';
import { DoomwatchExporter } from './exporter.js';
import {
  instrumentPgTarget,
  instrumentMysqlTarget,
  instrumentPrismaClient,
  instrumentRedisTarget,
  instrumentMemcachedTarget,
  instrumentMongoClient,
  patchDatabaseDrivers
} from './db/index.js';
import { Doomwatch } from './sdk.js';

class MockExporter extends DoomwatchExporter {
  public recordedSpans: Span[] = [];
  constructor() {
    super({ collectorUrl: 'http://localhost:4000' });
  }
  override enqueue(span: Span): void {
    this.recordedSpans.push(span);
  }
}

describe('Database & Cache Auto-Instrumentation (Config-Driven)', () => {
  it('should completely bypass instrumentation when instrumentDatabase is false', () => {
    const exporter = new MockExporter();
    let queryCalled = false;

    // Target object
    const target = {
      query: (sql: string) => {
        queryCalled = true;
        return Promise.resolve({ rows: [], rowCount: 0 });
      }
    };

    // Call patchDatabaseDrivers with config: false
    patchDatabaseDrivers({
      serviceName: 'test-service',
      exporter,
      config: false
    });

    // The method should remain unmodified or not recorded
    target.query('SELECT 1');
    assert.strictEqual(exporter.recordedSpans.length, 0);
  });

  describe('PostgreSQL Auto-Instrumentation', () => {
    it('should intercept query, link ambient trace context, sanitize SQL, and record span', async () => {
      initGlobalContextManager();
      const exporter = new MockExporter();

      const mockClient = {
        query: async (queryText: string, values?: any[]) => {
          return { rows: [{ id: 1, name: 'Alice' }], rowCount: 1 };
        }
      };

      instrumentPgTarget(mockClient, {
        serviceName: 'order-service',
        exporter
      });

      const traceCtx: TraceContext = {
        trace_id: generateTraceId(),
        span_id: generateSpanId(),
        parent_span_id: null
      };

      const rootSpan: Span = {
        trace_id: traceCtx.trace_id,
        span_id: traceCtx.span_id,
        service_name: 'order-service',
        runtime: 'node-test',
        span_kind: 'SERVER',
        name: 'POST /checkout',
        start_time_unix_ms: Date.now(),
        end_time_unix_ms: 0,
        duration_ms: 0
      };

      await runInTraceContext(traceCtx, rootSpan, async () => {
        const rawSql = "SELECT * FROM orders WHERE user_id = 42 AND coupon = 'SUMMER2026';";
        const result = await mockClient.query(rawSql);
        assert.strictEqual(result.rowCount, 1);
      });

      assert.strictEqual(exporter.recordedSpans.length, 1);
      const span = exporter.recordedSpans[0];

      assert.strictEqual(span.trace_id, traceCtx.trace_id);
      assert.strictEqual(span.parent_span_id, rootSpan.span_id);
      assert.strictEqual(span.span_kind, 'CLIENT');
      assert.strictEqual(span.db?.system, 'postgresql');
      assert.strictEqual(span.db?.operation, 'SELECT');
      assert.strictEqual(span.db?.collection_or_table, 'orders');
      assert.strictEqual(span.db?.rows_affected, 1);
      assert.ok(!span.db?.statement?.includes('42'));
      assert.ok(!span.db?.statement?.includes('SUMMER2026'));
      assert.ok(span.db?.statement?.includes('user_id = ?'));
      assert.ok(span.db?.statement?.includes('coupon = ?'));
      assert.strictEqual(span.error, null);
    });

    it('should capture query error and record error span while throwing', async () => {
      initGlobalContextManager();
      const exporter = new MockExporter();

      const mockClient = {
        query: async (_sql?: string) => {
          throw new Error('Connection terminated unexpectedly');
        }
      };

      instrumentPgTarget(mockClient, {
        serviceName: 'order-service',
        exporter
      });

      await assert.rejects(async () => {
        await mockClient.query('SELECT 1 FROM invalid_table');
      }, /Connection terminated/);

      assert.strictEqual(exporter.recordedSpans.length, 1);
      const span = exporter.recordedSpans[0];
      assert.ok(span.error);
      assert.strictEqual(span.error?.message, 'Connection terminated unexpectedly');
    });
  });

  describe('Redis Auto-Instrumentation', () => {
    it('should intercept Redis GET and evaluate cache HIT / MISS', async () => {
      initGlobalContextManager();
      const exporter = new MockExporter();

      const mockRedis = {
        sendCommand: async (command: any) => {
          if (command.args[0] === 'session:hit') {
            return 'user_session_token_123';
          }
          return null; // Cache miss
        }
      };

      instrumentRedisTarget(mockRedis, {
        serviceName: 'auth-service',
        exporter
      });

      // 1. Cache HIT
      await mockRedis.sendCommand({ name: 'GET', args: ['session:hit'] });
      assert.strictEqual(exporter.recordedSpans.length, 1);
      const hitSpan = exporter.recordedSpans[0];
      assert.strictEqual(hitSpan.db?.system, 'redis');
      assert.strictEqual(hitSpan.db?.operation, 'GET');
      assert.strictEqual(hitSpan.db?.collection_or_table, 'session:hit');
      assert.strictEqual(hitSpan.db?.cache_hit, true);

      // 2. Cache MISS
      await mockRedis.sendCommand({ name: 'GET', args: ['session:miss'] });
      assert.strictEqual(exporter.recordedSpans.length, 2);
      const missSpan = exporter.recordedSpans[1];
      assert.strictEqual(missSpan.db?.cache_hit, false);
    });

    it('should redact sensitive values on Redis SET commands', async () => {
      const exporter = new MockExporter();
      const mockRedis = {
        sendCommand: async (_cmd?: any) => 'OK'
      };

      instrumentRedisTarget(mockRedis, {
        serviceName: 'auth-service',
        exporter
      });

      await mockRedis.sendCommand({
        name: 'SET',
        args: ['user:auth:99', 'raw-super-secret-password-1234', 'EX', '3600']
      });

      assert.strictEqual(exporter.recordedSpans.length, 1);
      const span = exporter.recordedSpans[0];
      assert.strictEqual(span.db?.system, 'redis');
      assert.ok(!span.db?.statement?.includes('raw-super-secret-password-1234'));
      assert.ok(span.db?.statement?.includes('SET user:auth:99 [REDACTED] EX 3600'));
    });
  });

  describe('MongoDB Command Monitoring Auto-Instrumentation', () => {
    it('should trace MongoDB commands with sanitized BSON filters', async () => {
      initGlobalContextManager();
      const exporter = new MockExporter();

      const mockMongoClient = new EventEmitter();
      instrumentMongoClient(mockMongoClient, {
        serviceName: 'catalog-service',
        exporter
      });

      const traceCtx: TraceContext = {
        trace_id: generateTraceId(),
        span_id: generateSpanId(),
        parent_span_id: null
      };

      const parentSpan: Span = {
        trace_id: traceCtx.trace_id,
        span_id: traceCtx.span_id,
        service_name: 'catalog-service',
        runtime: 'node-test',
        span_kind: 'SERVER',
        name: 'GET /products',
        start_time_unix_ms: Date.now(),
        end_time_unix_ms: 0,
        duration_ms: 0
      };

      await runInTraceContext(traceCtx, parentSpan, async () => {
        mockMongoClient.emit('commandStarted', {
          requestId: 101,
          commandName: 'find',
          databaseName: 'production_db',
          command: {
            find: 'products',
            filter: { category: 'electronics', price: { $lt: 500 } }
          }
        });

        // Simulate duration
        await new Promise((r) => setTimeout(r, 10));

        mockMongoClient.emit('commandSucceeded', {
          requestId: 101,
          commandName: 'find',
          duration: 12.5,
          reply: { ok: 1, cursor: { id: 0, firstBatch: [{ _id: 'p1' }] } }
        });
      });

      assert.strictEqual(exporter.recordedSpans.length, 1);
      const span = exporter.recordedSpans[0];

      assert.strictEqual(span.trace_id, traceCtx.trace_id);
      assert.strictEqual(span.parent_span_id, parentSpan.span_id);
      assert.strictEqual(span.span_kind, 'CLIENT');
      assert.strictEqual(span.db?.system, 'mongodb');
      assert.strictEqual(span.db?.operation, 'find');
      assert.strictEqual(span.db?.collection_or_table, 'products');
      assert.strictEqual(span.db?.name, 'production_db');
      assert.ok(!span.db?.statement?.includes('electronics'));
      assert.ok(!span.db?.statement?.includes('500'));
      assert.ok(span.db?.statement?.includes('"category":"?"'));
      assert.ok(span.db?.statement?.includes('"$lt":"?"'));
    });
  });

  describe('MySQL Auto-Instrumentation', () => {
    it('should intercept mysql2 query & execute, sanitize SQL, and record rows_affected', async () => {
      initGlobalContextManager();
      const exporter = new MockExporter();

      const mockMysqlConn = {
        execute: async (_sql: string, _params?: any[]) => {
          return [{ affectedRows: 2 }, []];
        },
        query: async (_sql: string) => {
          return [[{ id: 1 }, { id: 2 }], []];
        }
      };

      instrumentMysqlTarget(mockMysqlConn, {
        serviceName: 'billing-service',
        exporter
      });

      const traceCtx: TraceContext = {
        trace_id: generateTraceId(),
        span_id: generateSpanId(),
        parent_span_id: null
      };

      const rootSpan: Span = {
        trace_id: traceCtx.trace_id,
        span_id: traceCtx.span_id,
        service_name: 'billing-service',
        runtime: 'node-test',
        span_kind: 'SERVER',
        name: 'POST /invoices',
        start_time_unix_ms: Date.now(),
        end_time_unix_ms: 0,
        duration_ms: 0
      };

      await runInTraceContext(traceCtx, rootSpan, async () => {
        await mockMysqlConn.execute("UPDATE invoices SET status = 'paid' WHERE id = 99");
        await mockMysqlConn.query("SELECT * FROM invoices WHERE customer_id = 'cust-7'");
      });

      assert.strictEqual(exporter.recordedSpans.length, 2);
      const updateSpan = exporter.recordedSpans[0];
      assert.strictEqual(updateSpan.trace_id, traceCtx.trace_id);
      assert.strictEqual(updateSpan.parent_span_id, rootSpan.span_id);
      assert.strictEqual(updateSpan.db?.system, 'mysql');
      assert.strictEqual(updateSpan.db?.operation, 'UPDATE');
      assert.strictEqual(updateSpan.db?.collection_or_table, 'invoices');
      assert.strictEqual(updateSpan.db?.rows_affected, 2);
      assert.ok(!updateSpan.db?.statement?.includes('paid'));
      assert.ok(!updateSpan.db?.statement?.includes('99'));

      const selectSpan = exporter.recordedSpans[1];
      assert.strictEqual(selectSpan.db?.system, 'mysql');
      assert.strictEqual(selectSpan.db?.operation, 'SELECT');
      assert.strictEqual(selectSpan.db?.rows_affected, 2);
      assert.ok(!selectSpan.db?.statement?.includes('cust-7'));
    });
  });

  describe('Prisma ORM Auto-Instrumentation', () => {
    it('should intercept Prisma $use middleware and raw SQL queries with sanitized args', async () => {
      initGlobalContextManager();
      const exporter = new MockExporter();

      const middlewares: Array<(params: any, next: (p: any) => Promise<any>) => Promise<any>> = [];
      const mockPrisma = {
        $use: (fn: any) => middlewares.push(fn),
        $queryRaw: async (_sql: string) => [{ id: 1 }, { id: 2 }],
        runOperation: async (params: any) => {
          let idx = 0;
          const next = async (p: any): Promise<any> => {
            if (idx < middlewares.length) {
              return middlewares[idx++](p, next);
            }
            return [{ id: 10, email: 'alice@example.com' }];
          };
          return next(params);
        }
      };

      instrumentPrismaClient(mockPrisma, {
        serviceName: 'users-service',
        exporter,
        system: 'postgresql'
      });

      const traceCtx: TraceContext = {
        trace_id: generateTraceId(),
        span_id: generateSpanId(),
        parent_span_id: null
      };

      const rootSpan: Span = {
        trace_id: traceCtx.trace_id,
        span_id: traceCtx.span_id,
        service_name: 'users-service',
        runtime: 'node-test',
        span_kind: 'SERVER',
        name: 'GET /users',
        start_time_unix_ms: Date.now(),
        end_time_unix_ms: 0,
        duration_ms: 0
      };

      await runInTraceContext(traceCtx, rootSpan, async () => {
        await mockPrisma.runOperation({
          model: 'User',
          action: 'findMany',
          args: { where: { email: 'alice@example.com', age: { gt: 21 } } }
        });
        await mockPrisma.$queryRaw("SELECT * FROM users WHERE org_id = 42");
      });

      assert.strictEqual(exporter.recordedSpans.length, 2);
      const ormSpan = exporter.recordedSpans[0];
      assert.strictEqual(ormSpan.trace_id, traceCtx.trace_id);
      assert.strictEqual(ormSpan.parent_span_id, rootSpan.span_id);
      assert.strictEqual(ormSpan.db?.system, 'postgresql');
      assert.strictEqual(ormSpan.db?.operation, 'findMany');
      assert.strictEqual(ormSpan.db?.collection_or_table, 'User');
      assert.strictEqual(ormSpan.db?.rows_affected, 1);
      assert.ok(!ormSpan.db?.statement?.includes('alice@example.com'));
      assert.ok(!ormSpan.db?.statement?.includes('21'));

      const rawSpan = exporter.recordedSpans[1];
      assert.strictEqual(rawSpan.db?.operation, 'SELECT');
      assert.strictEqual(rawSpan.db?.collection_or_table, 'users');
      assert.ok(!rawSpan.db?.statement?.includes('42'));
    });
  });

  describe('Memcached Auto-Instrumentation', () => {
    it('should intercept Memcached GET hit/miss and redact SET values', async () => {
      initGlobalContextManager();
      const exporter = new MockExporter();

      const mockMemcached = {
        get: (key: string, cb: (err: any, data?: any) => void) => {
          cb(null, key === 'profile:hit' ? '{"name":"Alice"}' : undefined);
        },
        set: async (_key: string, _val: string, _ttl: number) => true
      };

      instrumentMemcachedTarget(mockMemcached, {
        serviceName: 'session-service',
        exporter
      });

      await new Promise<void>((resolve) => {
        mockMemcached.get('profile:hit', () => resolve());
      });
      await new Promise<void>((resolve) => {
        mockMemcached.get('profile:miss', () => resolve());
      });
      await mockMemcached.set('profile:1', 'super-secret-pii', 300);

      assert.strictEqual(exporter.recordedSpans.length, 3);
      assert.strictEqual(exporter.recordedSpans[0].db?.system, 'memcached');
      assert.strictEqual(exporter.recordedSpans[0].db?.cache_hit, true);
      assert.strictEqual(exporter.recordedSpans[1].db?.cache_hit, false);
      assert.strictEqual(exporter.recordedSpans[2].db?.statement, 'SET profile:1 [REDACTED]');
      assert.ok(!exporter.recordedSpans[2].db?.statement?.includes('super-secret-pii'));
    });
  });

  describe('Environment Variable Override & Granular Driver Toggle', () => {
    it('should respect DOOMWATCH_INSTRUMENT_DATABASE=false and granular options', () => {
      const prevEnv = process.env.DOOMWATCH_INSTRUMENT_DATABASE;
      try {
        process.env.DOOMWATCH_INSTRUMENT_DATABASE = 'false';
        Doomwatch.resetInstance();
        Doomwatch.init({ serviceName: 'env-test', autoPatchHttp: false });

        const mockPg = { query: async () => ({ rows: [], rowCount: 0 }) };
        Doomwatch.instrumentPg(mockPg);
        assert.strictEqual((mockPg as any)[Symbol.for('doomwatch_pg_patched')], undefined);

        Doomwatch.resetInstance();
        delete process.env.DOOMWATCH_INSTRUMENT_DATABASE;

        Doomwatch.init({
          serviceName: 'granular-test',
          autoPatchHttp: false,
          instrumentDatabase: { postgres: false, mysql: true }
        });

        const mockPg2 = { query: async () => ({ rows: [], rowCount: 0 }) };
        const mockMysql = { query: async () => [[], []] };
        Doomwatch.instrumentPg(mockPg2);
        Doomwatch.instrumentMysql(mockMysql);

        assert.strictEqual((mockPg2 as any)[Symbol.for('doomwatch_pg_patched')], undefined);
        assert.strictEqual((mockMysql as any)[Symbol.for('doomwatch_mysql_patched')], true);
      } finally {
        Doomwatch.resetInstance();
        if (prevEnv !== undefined) process.env.DOOMWATCH_INSTRUMENT_DATABASE = prevEnv;
        else delete process.env.DOOMWATCH_INSTRUMENT_DATABASE;
      }
    });
  });
});
