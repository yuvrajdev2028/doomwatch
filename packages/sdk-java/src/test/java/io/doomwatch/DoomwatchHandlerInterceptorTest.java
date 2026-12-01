package io.doomwatch;

import io.doomwatch.context.DoomwatchContext;
import io.doomwatch.exporter.DoomwatchExporter;
import io.doomwatch.model.Span;
import io.doomwatch.model.SpanKind;
import io.doomwatch.spring.DoomwatchHandlerInterceptor;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.junit.jupiter.api.Test;
import org.springframework.web.servlet.HandlerMapping;

import java.lang.reflect.Proxy;
import java.util.*;

import static org.junit.jupiter.api.Assertions.*;

class DoomwatchHandlerInterceptorTest {

    @Test
    void testStandaloneHandlerInterceptorTracesAndEnrichesRoute() {
        List<Span> enqueuedSpans = new ArrayList<>();
        DoomwatchExporter mockExporter = new DoomwatchExporter("http://localhost:4000") {
            @Override
            public void enqueue(Span span) {
                enqueuedSpans.add(span);
            }
        };

        DoomwatchHandlerInterceptor interceptor =
                new DoomwatchHandlerInterceptor("catalog-service", mockExporter);

        Map<String, String> reqHeaders = new HashMap<>();
        reqHeaders.put("traceparent", "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01");
        Map<String, Object> attributes = new HashMap<>();
        attributes.put(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE, "/items/{id}");
        Map<String, String> respHeaders = new HashMap<>();

        HttpServletRequest request = (HttpServletRequest) Proxy.newProxyInstance(
                getClass().getClassLoader(),
                new Class<?>[]{HttpServletRequest.class},
                (proxy, method, args) -> switch (method.getName()) {
                    case "getMethod" -> "GET";
                    case "getRequestURI" -> "/items/42";
                    case "getQueryString" -> "expand=true";
                    case "getHeader" -> reqHeaders.get(((String) args[0]).toLowerCase());
                    case "getHeaderNames" -> Collections.enumeration(reqHeaders.keySet());
                    case "getAttribute" -> attributes.get(args[0]);
                    case "setAttribute" -> {
                        attributes.put((String) args[0], args[1]);
                        yield null;
                    }
                    default -> null;
                }
        );

        HttpServletResponse response = (HttpServletResponse) Proxy.newProxyInstance(
                getClass().getClassLoader(),
                new Class<?>[]{HttpServletResponse.class},
                (proxy, method, args) -> switch (method.getName()) {
                    case "setHeader" -> {
                        respHeaders.put((String) args[0], (String) args[1]);
                        yield null;
                    }
                    case "getStatus" -> 200;
                    default -> null;
                }
        );

        assertTrue(interceptor.preHandle(request, response, new Object()));
        assertNotNull(DoomwatchContext.getActiveTraceContext());
        assertEquals("4bf92f3577b34da6a3ce929d0e0e4736", DoomwatchContext.getActiveTraceContext().getTraceId());

        interceptor.afterCompletion(request, response, new Object(), null);
        assertNull(DoomwatchContext.getActiveTraceContext());

        assertEquals("4bf92f3577b34da6a3ce929d0e0e4736", respHeaders.get("x-tracing-id"));
        assertTrue(respHeaders.containsKey("traceparent"));

        assertEquals(1, enqueuedSpans.size());
        Span span = enqueuedSpans.get(0);
        assertEquals(SpanKind.SERVER, span.getSpanKind());
        assertEquals("GET /items/{id}", span.getName());
        assertEquals("/items/{id}", span.getHttp().getRoute());
        assertEquals(200, span.getHttp().getStatusCode());
    }
}
