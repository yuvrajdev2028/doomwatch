package io.doomwatch.db;

import io.doomwatch.context.DoomwatchContext;
import io.doomwatch.exporter.DoomwatchExporter;
import io.doomwatch.model.*;
import io.doomwatch.w3c.W3CTraceContext;

import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Proxy;
import java.util.*;

/**
 * Redis instrumentation helper and dynamic proxy wrapper for Java Redis clients
 * (Jedis, Lettuce, or custom Redis command interfaces).
 */
public final class DoomwatchRedisHelper {

    @FunctionalInterface
    public interface CheckedSupplier<T> {
        T get() throws Exception;
    }

    private DoomwatchRedisHelper() {}

    /**
     * Executes and traces a Redis command block, recording cache hits/misses and redacted arguments.
     */
    public static <T> T traceCommand(
            String command,
            List<String> args,
            String serviceName,
            DoomwatchExporter exporter,
            int maxStatementBytes,
            boolean enabled,
            CheckedSupplier<T> execution
    ) throws Exception {
        if (!enabled || exporter == null) {
            return execution.get();
        }

        TraceContext activeCtx = DoomwatchContext.getActiveTraceContext();
        Span parentSpan = DoomwatchContext.getActiveSpan();
        String traceId = activeCtx != null ? activeCtx.getTraceId() : W3CTraceContext.generateTraceId();
        String parentSpanId = parentSpan != null
                ? parentSpan.getSpanId()
                : (activeCtx != null ? activeCtx.getSpanId() : null);
        String childSpanId = W3CTraceContext.generateSpanId();
        long startTime = System.currentTimeMillis();

        T result = null;
        Throwable caught = null;
        try {
            result = execution.get();
            return result;
        } catch (Throwable t) {
            caught = t;
            if (t instanceof Exception) throw (Exception) t;
            if (t instanceof Error) throw (Error) t;
            throw new RuntimeException(t);
        } finally {
            recordSpan(command, args, serviceName, exporter, maxStatementBytes,
                    startTime, traceId, parentSpanId, childSpanId, result, caught);
        }
    }

    /**
     * Wraps a Redis client interface (such as JedisCommands or Lettuce RedisCommands)
     * in a dynamic proxy that traces command methods (get, set, del, hget, hset, exists, etc.).
     * Returns the raw target unchanged when disabled.
     */
    @SuppressWarnings("unchecked")
    public static <I, T extends I> I wrapClient(
            Class<I> iface,
            T target,
            String serviceName,
            DoomwatchExporter exporter,
            DatabaseInstrumentationConfig dbConfig
    ) {
        if (target == null) return null;
        if (dbConfig != null && !dbConfig.isRedis()) {
            return target;
        }
        int maxBytes = dbConfig != null ? dbConfig.getMaxStatementBytes() : 2048;

        return (I) Proxy.newProxyInstance(
                iface.getClassLoader(),
                new Class<?>[]{iface},
                (proxy, method, args) -> {
                    String cmd = method.getName().toUpperCase(Locale.ROOT);
                    List<String> strArgs = new ArrayList<>();
                    if (args != null) {
                        for (Object arg : args) {
                            strArgs.add(arg != null ? String.valueOf(arg) : "null");
                        }
                    }

                    TraceContext activeCtx = DoomwatchContext.getActiveTraceContext();
                    Span parentSpan = DoomwatchContext.getActiveSpan();
                    String traceId = activeCtx != null ? activeCtx.getTraceId() : W3CTraceContext.generateTraceId();
                    String parentSpanId = parentSpan != null
                            ? parentSpan.getSpanId()
                            : (activeCtx != null ? activeCtx.getSpanId() : null);
                    String childSpanId = W3CTraceContext.generateSpanId();
                    long startTime = System.currentTimeMillis();

                    Object result = null;
                    Throwable caught = null;
                    try {
                        if (!method.canAccess(target)) {
                            method.trySetAccessible();
                        }
                        result = method.invoke(target, args);
                        return result;
                    } catch (InvocationTargetException ite) {
                        caught = ite.getTargetException();
                        throw caught;
                    } catch (Throwable t) {
                        caught = t;
                        throw t;
                    } finally {
                        recordSpan(cmd, strArgs, serviceName, exporter, maxBytes,
                                startTime, traceId, parentSpanId, childSpanId, result, caught);
                    }
                }
        );
    }

    private static Boolean evaluateCacheHit(String command, Object result) {
        String op = command != null ? command.toUpperCase(Locale.ROOT) : "";
        if ("GET".equals(op) || "HGET".equals(op)) {
            return result != null;
        }
        if ("EXISTS".equals(op) || "HEXISTS".equals(op)) {
            if (result instanceof Boolean) return (Boolean) result;
            if (result instanceof Number) return ((Number) result).longValue() > 0;
        }
        return null;
    }

    private static void recordSpan(
            String command,
            List<String> args,
            String serviceName,
            DoomwatchExporter exporter,
            int maxStatementBytes,
            long startTime,
            String traceId,
            String parentSpanId,
            String childSpanId,
            Object result,
            Throwable error
    ) {
        try {
            if (exporter == null) return;
            long endTime = System.currentTimeMillis();
            long durationMs = Math.max(0, endTime - startTime);
            QuerySanitizer.RedisSanitizeResult sanitized =
                    QuerySanitizer.sanitizeRedisCommand(command, args, maxStatementBytes);

            Span span = new Span();
            span.setTraceId(traceId);
            span.setSpanId(childSpanId);
            span.setParentSpanId(parentSpanId);
            span.setServiceName(serviceName != null ? serviceName : "java-service");
            span.setRuntime("java-" + System.getProperty("java.version"));
            span.setSpanKind(SpanKind.CLIENT);
            span.setName("redis: " + sanitized.getOperation()
                    + (sanitized.getKey() != null ? " " + sanitized.getKey() : ""));
            span.setStartTimeUnixMs(startTime);
            span.setEndTimeUnixMs(endTime);
            span.setDurationMs(durationMs);

            DatabaseData db = new DatabaseData("redis", sanitized.getStatement());
            db.setOperation(sanitized.getOperation());
            db.setCollectionOrTable(sanitized.getKey());
            if (error == null) {
                db.setCacheHit(evaluateCacheHit(command, result));
            }
            span.setDb(db);

            if (error != null) {
                span.setError(SpanError.fromThrowable(error));
            }
            exporter.enqueue(span);
        } catch (Throwable ignored) {
            // Fail-open
        }
    }
}
