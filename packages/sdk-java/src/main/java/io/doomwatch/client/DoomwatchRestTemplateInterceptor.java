package io.doomwatch.client;

import io.doomwatch.exporter.DoomwatchExporter;
import org.springframework.http.HttpRequest;
import org.springframework.http.client.ClientHttpRequestExecution;
import org.springframework.http.client.ClientHttpRequestInterceptor;
import org.springframework.http.client.ClientHttpResponse;

import java.io.IOException;
import java.net.URI;
import java.util.*;

public class DoomwatchRestTemplateInterceptor implements ClientHttpRequestInterceptor {

    private final String serviceName;
    private final DoomwatchExporter exporter;
    private final int maxBodyBytes;
    private final List<String> redactedKeys;

    public DoomwatchRestTemplateInterceptor(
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

    public DoomwatchRestTemplateInterceptor(String serviceName, DoomwatchExporter exporter) {
        this(serviceName, exporter, 4096, Collections.emptyList());
    }

    @Override
    public ClientHttpResponse intercept(
            HttpRequest request,
            byte[] body,
            ClientHttpRequestExecution execution
    ) throws IOException {
        URI uri = request.getURI();
        if (DoomwatchHttpClientHelper.isCollectorRequest(uri, exporter)) {
            return execution.execute(request, body);
        }

        Map<String, Object> reqHeaders = new HashMap<>();
        request.getHeaders().forEach((k, v) -> reqHeaders.put(k, v.isEmpty() ? "" : v.get(0)));

        try (DoomwatchHttpClientHelper.ClientSpanRecorder recorder =
                     DoomwatchHttpClientHelper.startClientSpan(
                             request.getMethod().name(),
                             uri,
                             reqHeaders,
                             body,
                             serviceName,
                             exporter,
                             maxBodyBytes,
                             redactedKeys,
                             (name, value) -> {
                                 if (!request.getHeaders().containsKey(name)) {
                                     request.getHeaders().set(name, value);
                                 }
                             }
                     )) {
            try {
                ClientHttpResponse response = execution.execute(request, body);
                recorder.recordResponse(response.getStatusCode().value());
                return response;
            } catch (IOException | RuntimeException e) {
                recorder.recordError(e);
                throw e;
            }
        }
    }
}
