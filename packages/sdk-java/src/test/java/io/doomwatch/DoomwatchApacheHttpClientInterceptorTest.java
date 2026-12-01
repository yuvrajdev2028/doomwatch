package io.doomwatch;

import io.doomwatch.client.DoomwatchApacheHttpClientInterceptor;
import io.doomwatch.context.DoomwatchContext;
import io.doomwatch.context.TraceScope;
import io.doomwatch.exporter.DoomwatchExporter;
import io.doomwatch.model.Span;
import io.doomwatch.model.SpanKind;
import io.doomwatch.model.TraceContext;
import org.apache.hc.client5.http.classic.ExecChain;
import org.apache.hc.core5.http.ClassicHttpRequest;
import org.apache.hc.core5.http.ClassicHttpResponse;
import org.apache.hc.core5.http.ContentType;
import org.apache.hc.core5.http.io.entity.StringEntity;
import org.apache.hc.core5.http.message.BasicClassicHttpRequest;
import org.apache.hc.core5.http.message.BasicClassicHttpResponse;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class DoomwatchApacheHttpClientInterceptorTest {

    @Test
    void testApacheHttpClient5InjectsHeadersAndRecordsSpan() throws Exception {
        List<Span> enqueuedSpans = new ArrayList<>();
        DoomwatchExporter mockExporter = new DoomwatchExporter("http://localhost:4000") {
            @Override
            public void enqueue(Span span) {
                enqueuedSpans.add(span);
            }
        };

        DoomwatchApacheHttpClientInterceptor interceptor =
                new DoomwatchApacheHttpClientInterceptor("order-service", mockExporter);

        ClassicHttpRequest request = new BasicClassicHttpRequest("POST", "http://inventory-service:3002/reserve");
        request.setEntity(new StringEntity("{\"sku\":\"item-1\",\"token\":\"secret-123\"}", ContentType.APPLICATION_JSON));

        ExecChain chain = (req, scope) -> new BasicClassicHttpResponse(201, "Created");
        TraceContext activeCtx = new TraceContext("4bf92f3577b34da6a3ce929d0e0e4736", "00f067aa0ba902b7");

        try (TraceScope scope = DoomwatchContext.withTraceContext(activeCtx)) {
            ClassicHttpResponse response = interceptor.execute(request, null, chain);
            assertEquals(201, response.getCode());
        }

        assertTrue(request.containsHeader("traceparent"));
        assertTrue(request.containsHeader("x-tracing-id"));
        assertEquals("4bf92f3577b34da6a3ce929d0e0e4736", request.getFirstHeader("x-tracing-id").getValue());

        assertEquals(1, enqueuedSpans.size());
        Span span = enqueuedSpans.get(0);
        assertEquals(SpanKind.CLIENT, span.getSpanKind());
        assertEquals("4bf92f3577b34da6a3ce929d0e0e4736", span.getTraceId());
        assertEquals("00f067aa0ba902b7", span.getParentSpanId());
        assertEquals("POST /reserve", span.getName());
        assertEquals(201, span.getHttp().getStatusCode());
    }

    @Test
    void testSkipsCollectorIngestionCalls() throws Exception {
        List<Span> enqueuedSpans = new ArrayList<>();
        DoomwatchExporter mockExporter = new DoomwatchExporter("http://localhost:4000") {
            @Override
            public void enqueue(Span span) {
                enqueuedSpans.add(span);
            }
        };

        DoomwatchApacheHttpClientInterceptor interceptor =
                new DoomwatchApacheHttpClientInterceptor("order-service", mockExporter);

        ClassicHttpRequest collectorReq = new BasicClassicHttpRequest("POST", "http://localhost:4000/v1/traces");
        ExecChain chain = (req, scope) -> new BasicClassicHttpResponse(202, "Accepted");

        ClassicHttpResponse response = interceptor.execute(collectorReq, null, chain);
        assertEquals(202, response.getCode());
        assertFalse(collectorReq.containsHeader("traceparent"));
        assertTrue(enqueuedSpans.isEmpty());
    }
}
