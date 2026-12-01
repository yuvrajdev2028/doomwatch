package io.doomwatch.spring;

import io.doomwatch.context.DoomwatchContext;
import io.doomwatch.context.TraceScope;
import io.doomwatch.exporter.DoomwatchExporter;
import io.doomwatch.model.*;
import io.doomwatch.redact.Sanitizer;
import io.doomwatch.servlet.DoomwatchServletFilter;
import io.doomwatch.w3c.W3CTraceContext;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.HandlerMapping;

import java.util.*;

/**
 * Spring MVC {@link HandlerInterceptor} for incoming HTTP request tracing.
 *
 * <p>When used alongside {@link DoomwatchServletFilter}, enriches the active {@code SERVER}
 * span with the resolved Spring MVC route template ({@code BEST_MATCHING_PATTERN_ATTRIBUTE}).
 * When used standalone (without the servlet filter), extracts/generates W3C trace context,
 * binds {@link DoomwatchContext}, injects response headers, and records the {@code SERVER} span.
 */
public class DoomwatchHandlerInterceptor implements HandlerInterceptor {

    private static final String ATTR_OWNED_SPAN = "io.doomwatch.handler.span";
    private static final String ATTR_OWNED_SCOPE = "io.doomwatch.handler.scope";
    private static final String ATTR_START_TIME = "io.doomwatch.handler.startTime";

    private final String serviceName;
    private final DoomwatchExporter exporter;
    private final String runtime;

    public DoomwatchHandlerInterceptor(String serviceName, DoomwatchExporter exporter) {
        this.serviceName = serviceName != null ? serviceName : "java-service";
        this.exporter = exporter != null ? exporter : new DoomwatchExporter();
        this.runtime = "java-" + System.getProperty("java.version");
    }

    @Override
    public boolean preHandle(
            HttpServletRequest request,
            HttpServletResponse response,
            Object handler
    ) {
        Object existingSpanObj = request.getAttribute(DoomwatchServletFilter.ATTR_SPAN);
        if (existingSpanObj instanceof Span existingSpan) {
            enrichRoute(request, existingSpan);
            return true;
        }

        Map<String, String> incomingHeaders = new HashMap<>();
        Enumeration<String> headerNames = request.getHeaderNames();
        if (headerNames != null) {
            while (headerNames.hasMoreElements()) {
                String name = headerNames.nextElement();
                incomingHeaders.put(name.toLowerCase(), request.getHeader(name));
            }
        }

        TraceContext traceCtx = W3CTraceContext.extractOrGenerateTraceContext(incomingHeaders);
        String tpHeader = W3CTraceContext.formatTraceparent(traceCtx.getTraceId(), traceCtx.getSpanId());
        response.setHeader("traceparent", tpHeader);
        response.setHeader("x-tracing-id", traceCtx.getTraceId());

        long startTime = System.currentTimeMillis();
        String method = request.getMethod() != null ? request.getMethod() : "GET";
        String uri = request.getRequestURI() != null ? request.getRequestURI() : "/";
        String queryString = request.getQueryString();
        String fullUrl = queryString != null ? uri + "?" + queryString : uri;

        Span span = new Span();
        span.setTraceId(traceCtx.getTraceId());
        span.setSpanId(traceCtx.getSpanId());
        span.setParentSpanId(traceCtx.getParentSpanId());
        span.setServiceName(serviceName);
        span.setRuntime(runtime);
        span.setSpanKind(SpanKind.SERVER);
        span.setName(method + " " + uri);
        span.setStartTimeUnixMs(startTime);

        HttpData httpData = new HttpData(method, fullUrl);
        httpData.setRoute(uri);
        httpData.setRequestHeaders(Sanitizer.redactHeaders(incomingHeaders));
        span.setHttp(httpData);

        enrichRoute(request, span);

        TraceScope scope = DoomwatchContext.withTraceContext(traceCtx, span);
        request.setAttribute(ATTR_OWNED_SPAN, span);
        request.setAttribute(ATTR_OWNED_SCOPE, scope);
        request.setAttribute(ATTR_START_TIME, startTime);
        return true;
    }

    @Override
    public void afterCompletion(
            HttpServletRequest request,
            HttpServletResponse response,
            Object handler,
            Exception ex
    ) {
        Object ownedSpanObj = request.getAttribute(ATTR_OWNED_SPAN);
        Object existingFilterSpanObj = request.getAttribute(DoomwatchServletFilter.ATTR_SPAN);
        if (existingFilterSpanObj instanceof Span existingSpan) {
            enrichRoute(request, existingSpan);
        }

        if (!(ownedSpanObj instanceof Span span)) {
            return;
        }

        Object scopeObj = request.getAttribute(ATTR_OWNED_SCOPE);
        if (scopeObj instanceof TraceScope scope) {
            scope.close();
        }

        enrichRoute(request, span);
        long startTime = request.getAttribute(ATTR_START_TIME) instanceof Long ts
                ? ts
                : span.getStartTimeUnixMs();
        long endTime = System.currentTimeMillis();
        span.setEndTimeUnixMs(endTime);
        span.setDurationMs(Math.max(0, endTime - startTime));

        int statusCode = ex != null ? 500 : response.getStatus();
        if (span.getHttp() != null) {
            span.getHttp().setStatusCode(statusCode);
        }

        if (ex != null) {
            span.setError(SpanError.fromThrowable(ex));
        } else if (statusCode >= 500 && span.getError() == null) {
            span.setError(new SpanError("HttpError", "Request failed with HTTP status " + statusCode, null));
        }

        exporter.enqueue(span);
    }

    private static void enrichRoute(HttpServletRequest request, Span span) {
        Object bestPattern = request.getAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE);
        if (bestPattern != null) {
            String pattern = bestPattern.toString();
            if (!pattern.isEmpty()) {
                String method = request.getMethod() != null ? request.getMethod() : "GET";
                span.setName(method + " " + pattern);
                if (span.getHttp() != null) {
                    span.getHttp().setRoute(pattern);
                }
            }
        }
    }
}
