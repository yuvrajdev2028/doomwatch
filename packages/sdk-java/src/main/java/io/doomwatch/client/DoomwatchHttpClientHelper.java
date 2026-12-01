package io.doomwatch.client;

import io.doomwatch.context.DoomwatchContext;
import io.doomwatch.exporter.DoomwatchExporter;
import io.doomwatch.model.*;
import io.doomwatch.redact.Sanitizer;
import io.doomwatch.w3c.W3CTraceContext;

import java.net.URI;
import java.net.http.HttpRequest;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.function.BiConsumer;

public final class DoomwatchHttpClientHelper {

    private DoomwatchHttpClientHelper() {}

    public static class ClientSpanRecorder implements AutoCloseable {
        private final Span span;
        private final DoomwatchExporter exporter;
        private final long startTime;

        public ClientSpanRecorder(Span span, DoomwatchExporter exporter, long startTime) {
            this.span = span;
            this.exporter = exporter;
            this.startTime = startTime;
        }

        public Span getSpan() {
            return span;
        }

        public void recordResponse(int statusCode) {
            if (span.getHttp() != null) {
                span.getHttp().setStatusCode(statusCode);
            }
        }

        public void recordError(Throwable error) {
            if (error != null) {
                span.setError(SpanError.fromThrowable(error));
            }
        }

        @Override
        public void close() {
            long endTime = System.currentTimeMillis();
            span.setEndTimeUnixMs(endTime);
            span.setDurationMs(Math.max(0, endTime - startTime));
            if (exporter != null) {
                exporter.enqueue(span);
            }
        }
    }

    /**
     * Returns true if the target URI points to the Doomwatch Collector ingestion endpoint.
     */
    public static boolean isCollectorRequest(URI uri, DoomwatchExporter exporter) {
        if (uri == null || exporter == null || exporter.getEndpoint() == null) {
            return false;
        }
        String path = uri.getPath();
        return uri.getHost() != null
                && uri.getHost().equalsIgnoreCase(exporter.getEndpoint().getHost())
                && path != null
                && (path.contains("/v1/traces") || path.contains("/v1/telemetry"));
    }

    /**
     * Shared helper that resolves ambient trace context, injects W3C headers via the
     * caller-supplied callback, and initializes a {@link ClientSpanRecorder}.
     */
    public static ClientSpanRecorder startClientSpan(
            String method,
            URI uri,
            Map<String, Object> requestHeaders,
            byte[] requestBody,
            String serviceName,
            DoomwatchExporter exporter,
            int maxBodyBytes,
            List<String> redactedKeys,
            BiConsumer<String, String> headerInjector
    ) {
        TraceContext activeCtx = DoomwatchContext.getActiveTraceContext();
        Span activeSpan = DoomwatchContext.getActiveSpan();

        String traceId = activeCtx != null ? activeCtx.getTraceId() : W3CTraceContext.generateTraceId();
        String childSpanId = W3CTraceContext.generateSpanId();
        String parentSpanId = activeSpan != null
                ? activeSpan.getSpanId()
                : (activeCtx != null ? activeCtx.getSpanId() : null);

        String tpHeader = W3CTraceContext.formatTraceparent(traceId, childSpanId);
        if (headerInjector != null) {
            headerInjector.accept("traceparent", tpHeader);
            headerInjector.accept("x-tracing-id", traceId);
        }

        long startTime = System.currentTimeMillis();
        String safeMethod = method != null ? method.toUpperCase() : "GET";
        String path = (uri != null && uri.getPath() != null && !uri.getPath().isEmpty()) ? uri.getPath() : "/";

        Span span = new Span();
        span.setTraceId(traceId);
        span.setSpanId(childSpanId);
        span.setParentSpanId(parentSpanId);
        span.setServiceName(serviceName != null ? serviceName : "java-service");
        span.setRuntime("java-" + System.getProperty("java.version"));
        span.setSpanKind(SpanKind.CLIENT);
        span.setName(safeMethod + " " + path);
        span.setStartTimeUnixMs(startTime);

        HttpData httpData = new HttpData(safeMethod, uri != null ? uri.toString() : path);
        httpData.setRoute(path);
        if (requestHeaders != null && !requestHeaders.isEmpty()) {
            httpData.setRequestHeaders(Sanitizer.redactHeaders(requestHeaders));
        }
        if (requestBody != null && requestBody.length > 0) {
            List<String> keys = redactedKeys != null ? redactedKeys : Collections.emptyList();
            httpData.setRequestBody(Sanitizer.sanitizePayload(requestBody, maxBodyBytes, keys));
        }
        span.setHttp(httpData);

        return new ClientSpanRecorder(span, exporter, startTime);
    }

    public static ClientSpanRecorder instrument(
            HttpRequest.Builder builder,
            String method,
            URI uri,
            String serviceName,
            DoomwatchExporter exporter
    ) {
        return startClientSpan(
                method,
                uri,
                null,
                null,
                serviceName,
                exporter,
                4096,
                Collections.emptyList(),
                builder::header
        );
    }
}
