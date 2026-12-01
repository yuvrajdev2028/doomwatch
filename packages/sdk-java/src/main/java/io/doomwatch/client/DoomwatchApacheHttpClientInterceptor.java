package io.doomwatch.client;

import io.doomwatch.exporter.DoomwatchExporter;
import org.apache.hc.client5.http.classic.ExecChain;
import org.apache.hc.client5.http.classic.ExecChainHandler;
import org.apache.hc.core5.http.ClassicHttpRequest;
import org.apache.hc.core5.http.ClassicHttpResponse;
import org.apache.hc.core5.http.Header;
import org.apache.hc.core5.http.HttpEntity;
import org.apache.hc.core5.http.HttpException;
import org.apache.hc.core5.http.HttpRequestInterceptor;

import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.URISyntaxException;
import java.util.*;

/**
 * Apache HttpClient 5 {@link ExecChainHandler} that automatically injects W3C
 * {@code traceparent} and {@code x-tracing-id} headers on outgoing HTTP calls
 * and records {@code CLIENT} spans.
 *
 * <pre>
 * CloseableHttpClient client = HttpClients.custom()
 *     .addExecInterceptorFirst("doomwatch", new DoomwatchApacheHttpClientInterceptor("order-service", exporter))
 *     .build();
 * </pre>
 */
public class DoomwatchApacheHttpClientInterceptor implements ExecChainHandler {

    private final String serviceName;
    private final DoomwatchExporter exporter;
    private final int maxBodyBytes;
    private final List<String> redactedKeys;

    public DoomwatchApacheHttpClientInterceptor(
            String serviceName,
            DoomwatchExporter exporter,
            int maxBodyBytes,
            List<String> redactedKeys
    ) {
        this.serviceName = serviceName != null ? serviceName : "java-service";
        this.exporter = exporter != null ? exporter : new DoomwatchExporter();
        this.maxBodyBytes = maxBodyBytes;
        this.redactedKeys = redactedKeys != null ? redactedKeys : Collections.emptyList();
    }

    public DoomwatchApacheHttpClientInterceptor(String serviceName, DoomwatchExporter exporter) {
        this(serviceName, exporter, 4096, Collections.emptyList());
    }

    @Override
    public ClassicHttpResponse execute(
            ClassicHttpRequest request,
            ExecChain.Scope scope,
            ExecChain chain
    ) throws IOException, HttpException {
        URI uri = resolveUri(request);
        if (DoomwatchHttpClientHelper.isCollectorRequest(uri, exporter)) {
            return chain.proceed(request, scope);
        }

        Map<String, Object> reqHeaders = new HashMap<>();
        for (Header header : request.getHeaders()) {
            reqHeaders.put(header.getName(), header.getValue());
        }

        byte[] bodyBytes = extractRepeatableBody(request.getEntity());

        try (DoomwatchHttpClientHelper.ClientSpanRecorder recorder =
                     DoomwatchHttpClientHelper.startClientSpan(
                             request.getMethod(),
                             uri,
                             reqHeaders,
                             bodyBytes,
                             serviceName,
                             exporter,
                             maxBodyBytes,
                             redactedKeys,
                             (name, value) -> {
                                 if (!request.containsHeader(name)) {
                                     request.setHeader(name, value);
                                 }
                             }
                     )) {
            try {
                ClassicHttpResponse response = chain.proceed(request, scope);
                if (response != null) {
                    recorder.recordResponse(response.getCode());
                }
                return response;
            } catch (IOException | HttpException | RuntimeException e) {
                recorder.recordError(e);
                throw e;
            }
        }
    }

    /**
     * Convenience {@link HttpRequestInterceptor} for callers that only need header propagation.
     */
    public HttpRequestInterceptor asRequestInterceptor() {
        return (request, entity, context) -> {
            URI uri = null;
            try {
                uri = request.getUri();
            } catch (URISyntaxException ignored) {
            }
            if (DoomwatchHttpClientHelper.isCollectorRequest(uri, exporter)) {
                return;
            }
            try (DoomwatchHttpClientHelper.ClientSpanRecorder ignoredRecorder =
                         DoomwatchHttpClientHelper.startClientSpan(
                                 request.getMethod(),
                                 uri,
                                 null,
                                 null,
                                 serviceName,
                                 exporter,
                                 maxBodyBytes,
                                 redactedKeys,
                                 (name, value) -> {
                                     if (!request.containsHeader(name)) {
                                         request.setHeader(name, value);
                                     }
                                 }
                         )) {
                // Header-only interceptor closes immediately when used standalone
            }
        };
    }

    private static URI resolveUri(ClassicHttpRequest request) {
        try {
            return request.getUri();
        } catch (URISyntaxException e) {
            String path = request.getPath();
            return URI.create(path != null ? path : "/");
        }
    }

    private static byte[] extractRepeatableBody(HttpEntity entity) {
        if (entity == null || !entity.isRepeatable()) {
            return null;
        }
        try (InputStream is = entity.getContent()) {
            return is != null ? is.readAllBytes() : null;
        } catch (IOException | UnsupportedOperationException ignored) {
            return null;
        }
    }
}
