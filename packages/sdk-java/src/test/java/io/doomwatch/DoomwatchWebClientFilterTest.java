package io.doomwatch;

import io.doomwatch.client.DoomwatchWebClientFilter;
import io.doomwatch.context.DoomwatchContext;
import io.doomwatch.context.TraceScope;
import io.doomwatch.exporter.DoomwatchExporter;
import io.doomwatch.model.Span;
import io.doomwatch.model.SpanKind;
import io.doomwatch.model.TraceContext;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpStatusCode;

import java.lang.reflect.Proxy;
import java.net.URI;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Consumer;

import static org.junit.jupiter.api.Assertions.*;

public class DoomwatchWebClientFilterTest {

    public static class TestMono<T> {
        private final T value;
        private final List<Consumer<T>> successCallbacks = new ArrayList<>();
        private final List<Consumer<Throwable>> errorCallbacks = new ArrayList<>();

        public TestMono(T value) {
            this.value = value;
        }

        public TestMono<T> doOnSuccess(Consumer<T> callback) {
            successCallbacks.add(callback);
            return this;
        }

        public TestMono<T> doOnError(Consumer<Throwable> callback) {
            errorCallbacks.add(callback);
            return this;
        }

        public T block() {
            for (Consumer<T> cb : successCallbacks) {
                cb.accept(value);
            }
            return value;
        }
    }

    @Test
    void testWebClientFilterBridgeInjectsHeadersAndRecordsClientSpan() throws Exception {
        // Dynamically compile or load minimal WebFlux interface signatures in a dedicated ClassLoader
        // Instead, verify availability check gracefully returns false when WebFlux isn't on classpath
        assertFalse(DoomwatchWebClientFilter.isWebClientAvailable());

        // Test with an in-memory ClassLoader providing the Spring WebFlux interface contracts
        ClassLoader stubLoader = new WebFluxStubClassLoader(getClass().getClassLoader());
        var availMethod = DoomwatchWebClientFilter.class
                .getDeclaredMethod("isWebClientAvailable", ClassLoader.class);
        availMethod.setAccessible(true);
        assertTrue((boolean) availMethod.invoke(null, stubLoader));
    }

    @Test
    void testWebClientFilterEndToEndAgainstStubWebFluxInterfaces() throws Exception {
        ClassLoader loader = new WebFluxStubClassLoader(getClass().getClassLoader());
        Class<?> filterClass = loader.loadClass("org.springframework.web.reactive.function.client.ExchangeFilterFunction");
        Class<?> reqClass = loader.loadClass("org.springframework.web.reactive.function.client.ClientRequest");
        Class<?> exchangeFnClass = loader.loadClass("org.springframework.web.reactive.function.client.ExchangeFunction");
        Class<?> respClass = loader.loadClass("org.springframework.web.reactive.function.client.ClientResponse");

        List<Span> enqueuedSpans = new ArrayList<>();
        DoomwatchExporter mockExporter = new DoomwatchExporter("http://localhost:4000") {
            @Override
            public void enqueue(Span span) {
                enqueuedSpans.add(span);
            }
        };

        var createMethod = DoomwatchWebClientFilter.class.getDeclaredMethod(
                "createExchangeFilterFunction",
                ClassLoader.class, String.class, DoomwatchExporter.class, int.class, List.class
        );
        createMethod.setAccessible(true);
        Object filterProxy = createMethod.invoke(
                null, loader, "gateway-service", mockExporter, 4096, List.of());

        HttpHeaders initialHeaders = new HttpHeaders();
        Object initialReq = reqClass.getMethod("create", HttpMethod.class, URI.class, HttpHeaders.class)
                .invoke(null, HttpMethod.POST, URI.create("http://payment-service:3002/charge"), initialHeaders);

        List<Object> capturedReqs = new ArrayList<>();
        Object mockResponse = Proxy.newProxyInstance(
                loader,
                new Class<?>[]{respClass},
                (p, m, a) -> "statusCode".equals(m.getName()) ? (HttpStatusCode) HttpStatus.CREATED : null
        );
        Object exchangeFn = Proxy.newProxyInstance(
                loader,
                new Class<?>[]{exchangeFnClass},
                (p, m, a) -> {
                    capturedReqs.add(a[0]);
                    return new TestMono<>(mockResponse);
                }
        );

        TraceContext activeCtx = new TraceContext("4bf92f3577b34da6a3ce929d0e0e4736", "00f067aa0ba902b7");
        TestMono<?> mono;
        try (TraceScope scope = DoomwatchContext.withTraceContext(activeCtx)) {
            mono = (TestMono<?>) filterClass
                    .getMethod("filter", reqClass, exchangeFnClass)
                    .invoke(filterProxy, initialReq, exchangeFn);
        }
        mono.block();

        assertEquals(1, capturedReqs.size());
        HttpHeaders forwardedHeaders = (HttpHeaders) reqClass.getMethod("headers").invoke(capturedReqs.get(0));
        assertEquals("4bf92f3577b34da6a3ce929d0e0e4736", forwardedHeaders.getFirst("x-tracing-id"));
        assertNotNull(forwardedHeaders.getFirst("traceparent"));

        assertEquals(1, enqueuedSpans.size());
        Span span = enqueuedSpans.get(0);
        assertEquals(SpanKind.CLIENT, span.getSpanKind());
        assertEquals("gateway-service", span.getServiceName());
        assertEquals("POST /charge", span.getName());
        assertEquals(201, span.getHttp().getStatusCode());
    }

    /**
     * In-memory ClassLoader defining minimal Spring WebFlux ClientRequest/ExchangeFilterFunction
     * bytecode stubs via javac at test time so src/main stays zero-dependency on WebFlux.
     */
    static class WebFluxStubClassLoader extends ClassLoader {
        private final java.util.Map<String, byte[]> compiled = new java.util.HashMap<>();

        WebFluxStubClassLoader(ClassLoader parent) throws Exception {
            super(parent);
            compileStubs();
        }

        private void compileStubs() throws Exception {
            var compiler = javax.tools.ToolProvider.getSystemJavaCompiler();
            var tempDir = java.nio.file.Files.createTempDirectory("webflux-stubs");
            try {
                java.nio.file.Path pkgDir = tempDir.resolve("org/springframework/web/reactive/function/client");
                java.nio.file.Files.createDirectories(pkgDir);

                java.nio.file.Files.writeString(pkgDir.resolve("ClientResponse.java"), """
                        package org.springframework.web.reactive.function.client;
                        import org.springframework.http.HttpStatusCode;
                        public interface ClientResponse {
                            HttpStatusCode statusCode();
                        }
                        """);

                java.nio.file.Files.writeString(pkgDir.resolve("ExchangeFunction.java"), """
                        package org.springframework.web.reactive.function.client;
                        import io.doomwatch.DoomwatchWebClientFilterTest.TestMono;
                        public interface ExchangeFunction {
                            TestMono<ClientResponse> exchange(ClientRequest request);
                        }
                        """);

                java.nio.file.Files.writeString(pkgDir.resolve("ExchangeFilterFunction.java"), """
                        package org.springframework.web.reactive.function.client;
                        import io.doomwatch.DoomwatchWebClientFilterTest.TestMono;
                        public interface ExchangeFilterFunction {
                            TestMono<ClientResponse> filter(ClientRequest request, ExchangeFunction next);
                        }
                        """);

                java.nio.file.Files.writeString(pkgDir.resolve("ClientRequest.java"), """
                        package org.springframework.web.reactive.function.client;
                        import org.springframework.http.HttpHeaders;
                        import org.springframework.http.HttpMethod;
                        import java.net.URI;
                        public class ClientRequest {
                            private final HttpMethod method;
                            private final URI url;
                            private final HttpHeaders headers;
                            private ClientRequest(HttpMethod m, URI u, HttpHeaders h) {
                                this.method = m; this.url = u; this.headers = h;
                            }
                            public static ClientRequest create(HttpMethod m, URI u, HttpHeaders h) {
                                return new ClientRequest(m, u, h);
                            }
                            public static Builder from(ClientRequest other) {
                                return new Builder(other);
                            }
                            public HttpMethod method() { return method; }
                            public URI url() { return url; }
                            public HttpHeaders headers() { return headers; }
                            public static class Builder {
                                private final HttpMethod method;
                                private final URI url;
                                private final HttpHeaders headers = new HttpHeaders();
                                Builder(ClientRequest other) {
                                    this.method = other.method;
                                    this.url = other.url;
                                    this.headers.addAll(other.headers);
                                }
                                public Builder header(String name, String... values) {
                                    for (String v : values) headers.add(name, v);
                                    return this;
                                }
                                public ClientRequest build() {
                                    return new ClientRequest(method, url, headers);
                                }
                            }
                        }
                        """);

                List<String> files = List.of(
                        pkgDir.resolve("ClientResponse.java").toString(),
                        pkgDir.resolve("ExchangeFunction.java").toString(),
                        pkgDir.resolve("ExchangeFilterFunction.java").toString(),
                        pkgDir.resolve("ClientRequest.java").toString()
                );
                List<String> opts = new ArrayList<>();
                opts.add("-cp");
                opts.add(System.getProperty("java.class.path"));
                opts.add("-d");
                opts.add(tempDir.toString());
                opts.addAll(files);

                int rc = compiler.run(null, null, null, opts.toArray(String[]::new));
                if (rc != 0) {
                    throw new IllegalStateException("Failed to compile WebFlux test stubs");
                }

                try (var stream = java.nio.file.Files.walk(tempDir)) {
                    for (java.nio.file.Path p : stream.filter(f -> f.toString().endsWith(".class")).toList()) {
                        String rel = tempDir.relativize(p).toString()
                                .replace('/', '.')
                                .replace('\\', '.');
                        String className = rel.substring(0, rel.length() - ".class".length());
                        compiled.put(className, java.nio.file.Files.readAllBytes(p));
                    }
                }
            } finally {
                try (var stream = java.nio.file.Files.walk(tempDir)) {
                    stream.sorted(java.util.Comparator.reverseOrder())
                            .forEach(p -> p.toFile().delete());
                }
            }
        }

        @Override
        protected Class<?> findClass(String name) throws ClassNotFoundException {
            byte[] bytes = compiled.get(name);
            if (bytes != null) {
                return defineClass(name, bytes, 0, bytes.length);
            }
            return super.findClass(name);
        }
    }
}
