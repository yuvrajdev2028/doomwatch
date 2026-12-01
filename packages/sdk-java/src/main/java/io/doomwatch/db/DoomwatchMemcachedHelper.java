package io.doomwatch.db;

import io.doomwatch.context.DoomwatchContext;
import io.doomwatch.exporter.DoomwatchExporter;
import io.doomwatch.model.*;
import io.doomwatch.w3c.W3CTraceContext;

import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Proxy;
import java.util.*;

/**
 * Memcached instrumentation helper and dynamic proxy wrapper for Java Memcached clients
 * (Spymemcached, XMemcached, or custom Memcached command interfaces).
 */
public final class DoomwatchMemcachedHelper {

    @FunctionalInterface
    public interface CheckedSupplier<T> {
        T get() throws Exception;
    }

    private DoomwatchMemcachedHelper() {}

    public static <T> T traceCommand(
            String command,
            List<String> keys,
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
            recordSpan(command, keys, serviceName, exporter, maxStatementBytes,
                    startTime, traceId, parentSpanId, childSpanId, result, caught);
        }
    }

    @SuppressWarnings("unchecked")
    public static <I, T extends I> I wrapClient(
            Class<I> iface,
            T target,
            String serviceName,
            DoomwatchExporter exporter,
            DatabaseInstrumentationConfig dbConfig
    ) {
        if (target == null) return null;
        if (dbConfig != null && !dbConfig.isMemcached()) {
            return target;
        }
        int maxBytes = dbConfig != null ? dbConfig.getMaxStatementBytes() : 2048;

        return (I) Proxy.newProxyInstance(
                iface.getClassLoader(),
                new Class<?>[]{iface},
                (proxy, method, args) -> {
                    String cmd = method.getName().toUpperCase(Locale.ROOT);
                    List<String> keys = extractKeys(cmd, args);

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
                        recordSpan(cmd, keys, serviceName, exporter, maxBytes,
                                startTime, traceId, parentSpanId, childSpanId, result, caught);
                    }
                }
        );
    }

    private static List<String> extractKeys(String cmd, Object[] args) {
        if (args == null || args.length == 0) return Collections.emptyList();
        Object first = args[0];
        if (first instanceof Collection<?>) {
            List<String> out = new ArrayList<>();
            for (Object item : (Collection<?>) first) {
                out.add(String.valueOf(item));
            }
            return out;
        }
        if (first != null) {
            return List.of(String.valueOf(first));
        }
        return Collections.emptyList();
    }

    private static Boolean evaluateCacheHit(String command, Object result) {
        String op = command != null ? command.toUpperCase(Locale.ROOT) : "";
        if ("GET".equals(op) || "GETS".equals(op)) {
            return result != null;
        }
        if ("GETBULK".equals(op) || "GETMULTI".equals(op)) {
            if (result instanceof Map<?, ?>) return !((Map<?, ?>) result).isEmpty();
            return result != null;
        }
        return null;
    }

    private static void recordSpan(
            String command,
            List<String> keys,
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
            QuerySanitizer.MemcachedSanitizeResult sanitized =
                    QuerySanitizer.sanitizeMemcachedCommand(command, keys, maxStatementBytes);

            Span span = new Span();
            span.setTraceId(traceId);
            span.setSpanId(childSpanId);
            span.setParentSpanId(parentSpanId);
            span.setServiceName(serviceName != null ? serviceName : "java-service");
            span.setRuntime("java-" + System.getProperty("java.version"));
            span.setSpanKind(SpanKind.CLIENT);
            span.setName("memcached: " + sanitized.getOperation()
                    + (sanitized.getKey() != null ? " " + sanitized.getKey() : ""));
            span.setStartTimeUnixMs(startTime);
            span.setEndTimeUnixMs(endTime);
            span.setDurationMs(durationMs);

            DatabaseData db = new DatabaseData("memcached", sanitized.getStatement());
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
