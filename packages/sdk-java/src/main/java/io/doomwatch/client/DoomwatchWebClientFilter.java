package io.doomwatch.client;

import io.doomwatch.exporter.DoomwatchExporter;

import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.net.URI;
import java.util.*;
import java.util.function.Consumer;

/**
 * Spring WebFlux {@code WebClient} filter bridge ({@code ExchangeFilterFunction}).
 *
 * <p>Implemented via reflective invocation so {@code doomwatch-java} remains lightweight
 * when Spring WebFlux / Reactor are not on the classpath, while providing zero-overhead
 * {@code ExchangeFilterFunction} integration when WebFlux is present.
 *
 * <pre>
 * WebClient.Builder builder = WebClient.builder();
 * DoomwatchWebClientFilter.instrumentBuilder(builder, "order-service", exporter);
 * </pre>
 */
public final class DoomwatchWebClientFilter {

    private static final String EXCHANGE_FILTER_CLASS =
            "org.springframework.web.reactive.function.client.ExchangeFilterFunction";
    private static final String CLIENT_REQUEST_CLASS =
            "org.springframework.web.reactive.function.client.ClientRequest";

    private DoomwatchWebClientFilter() {}

    /**
     * Checks whether Spring WebFlux {@code ExchangeFilterFunction} is available on the classpath.
     */
    public static boolean isWebClientAvailable() {
        return isWebClientAvailable(DoomwatchWebClientFilter.class.getClassLoader());
    }

    static boolean isWebClientAvailable(ClassLoader classLoader) {
        try {
            Class.forName(EXCHANGE_FILTER_CLASS, false, classLoader);
            Class.forName(CLIENT_REQUEST_CLASS, false, classLoader);
            return true;
        } catch (ClassNotFoundException e) {
            return false;
        }
    }

    /**
     * Attaches the Doomwatch {@code ExchangeFilterFunction} to a Spring {@code WebClient.Builder}
     * instance if Spring WebFlux is available on the classpath.
     */
    public static Object instrumentBuilder(
            Object webClientBuilder,
            String serviceName,
            DoomwatchExporter exporter,
            int maxBodyBytes,
            List<String> redactedKeys
    ) {
        if (webClientBuilder == null) {
            return null;
        }
        ClassLoader cl = webClientBuilder.getClass().getClassLoader();
        if (!isWebClientAvailable(cl)) {
            return webClientBuilder;
        }
        try {
            Class<?> filterInterface = Class.forName(EXCHANGE_FILTER_CLASS, true, cl);
            Object filter = createExchangeFilterFunction(
                    cl, serviceName, exporter, maxBodyBytes, redactedKeys);
            Method filterMethod = webClientBuilder.getClass().getMethod("filter", filterInterface);
            filterMethod.invoke(webClientBuilder, filter);
        } catch (ReflectiveOperationException ignored) {
            // Fail-open: never break host builder if incompatible WebClient version
        }
        return webClientBuilder;
    }

    public static Object instrumentBuilder(
            Object webClientBuilder,
            String serviceName,
            DoomwatchExporter exporter
    ) {
        return instrumentBuilder(webClientBuilder, serviceName, exporter, 4096, Collections.emptyList());
    }

    /**
     * Creates a dynamic {@code org.springframework.web.reactive.function.client.ExchangeFilterFunction}
     * proxy for Spring WebClient.
     */
    public static Object createExchangeFilterFunction(
            String serviceName,
            DoomwatchExporter exporter,
            int maxBodyBytes,
            List<String> redactedKeys
    ) {
        return createExchangeFilterFunction(
                DoomwatchWebClientFilter.class.getClassLoader(),
                serviceName,
                exporter,
                maxBodyBytes,
                redactedKeys
        );
    }

    static Object createExchangeFilterFunction(
            ClassLoader classLoader,
            String serviceName,
            DoomwatchExporter exporter,
            int maxBodyBytes,
            List<String> redactedKeys
    ) {
        try {
            Class<?> filterInterface = Class.forName(EXCHANGE_FILTER_CLASS, true, classLoader);
            Class<?> clientRequestClass = Class.forName(CLIENT_REQUEST_CLASS, true, classLoader);
            DoomwatchExporter safeExporter = exporter != null ? exporter : new DoomwatchExporter();
            List<String> safeRedacted = redactedKeys != null ? redactedKeys : Collections.emptyList();

            return Proxy.newProxyInstance(
                    classLoader,
                    new Class<?>[]{filterInterface},
                    (proxy, method, args) -> {
                        if ("filter".equals(method.getName()) && args != null && args.length == 2) {
                            return invokeFilter(
                                    clientRequestClass,
                                    args[0],
                                    args[1],
                                    serviceName,
                                    safeExporter,
                                    maxBodyBytes,
                                    safeRedacted
                            );
                        }
                        if ("toString".equals(method.getName())) {
                            return "DoomwatchWebClientFilter";
                        }
                        if ("hashCode".equals(method.getName())) {
                            return System.identityHashCode(proxy);
                        }
                        if ("equals".equals(method.getName())) {
                            return proxy == args[0];
                        }
                        return null;
                    }
            );
        } catch (ClassNotFoundException e) {
            throw new IllegalStateException("Spring WebFlux is not present on the classpath", e);
        }
    }

    private static Object invokeFilter(
            Class<?> clientRequestClass,
            Object clientRequest,
            Object exchangeFunction,
            String serviceName,
            DoomwatchExporter exporter,
            int maxBodyBytes,
            List<String> redactedKeys
    ) throws ReflectiveOperationException {
        URI uri = (URI) clientRequest.getClass().getMethod("url").invoke(clientRequest);
        Method exchangeMethod = findExchangeMethod(exchangeFunction.getClass(), clientRequestClass);

        if (DoomwatchHttpClientHelper.isCollectorRequest(uri, exporter)) {
            return exchangeMethod.invoke(exchangeFunction, clientRequest);
        }

        Object httpMethodObj = clientRequest.getClass().getMethod("method").invoke(clientRequest);
        String httpMethod = httpMethodObj != null ? httpMethodObj.toString() : "GET";
        Object headersObj = clientRequest.getClass().getMethod("headers").invoke(clientRequest);
        Map<String, Object> reqHeaders = extractHeaders(headersObj);

        Object requestBuilder = clientRequestClass.getMethod("from", clientRequestClass).invoke(null, clientRequest);
        Method headerBuilderMethod = requestBuilder.getClass().getMethod("header", String.class, String[].class);

        DoomwatchHttpClientHelper.ClientSpanRecorder recorder =
                DoomwatchHttpClientHelper.startClientSpan(
                        httpMethod,
                        uri,
                        reqHeaders,
                        null,
                        serviceName,
                        exporter,
                        maxBodyBytes,
                        redactedKeys,
                        (name, value) -> {
                            if (!reqHeaders.containsKey(name)) {
                                try {
                                    headerBuilderMethod.invoke(requestBuilder, name, new String[]{value});
                                } catch (ReflectiveOperationException ignored) {
                                }
                            }
                        }
                );

        Object mutatedRequest = requestBuilder.getClass().getMethod("build").invoke(requestBuilder);
        Object mono;
        try {
            mono = exchangeMethod.invoke(exchangeFunction, mutatedRequest);
        } catch (ReflectiveOperationException ex) {
            recorder.recordError(ex.getCause() != null ? ex.getCause() : ex);
            recorder.close();
            throw ex;
        }

        return attachReactorCallbacks(mono, recorder);
    }

    private static Object attachReactorCallbacks(
            Object mono,
            DoomwatchHttpClientHelper.ClientSpanRecorder recorder
    ) {
        if (mono == null) {
            recorder.close();
            return null;
        }
        try {
            Consumer<Object> onSuccess = response -> {
                if (response != null) {
                    try {
                        Object statusObj = response.getClass().getMethod("statusCode").invoke(response);
                        if (statusObj != null) {
                            Object valueObj = statusObj.getClass().getMethod("value").invoke(statusObj);
                            if (valueObj instanceof Number num) {
                                recorder.recordResponse(num.intValue());
                            }
                        }
                    } catch (ReflectiveOperationException ignored) {
                    }
                }
                recorder.close();
            };

            Consumer<Throwable> onError = error -> {
                recorder.recordError(error);
                recorder.close();
            };

            Object withSuccess = mono.getClass().getMethod("doOnSuccess", Consumer.class).invoke(mono, onSuccess);
            return withSuccess.getClass().getMethod("doOnError", Consumer.class).invoke(withSuccess, onError);
        } catch (ReflectiveOperationException e) {
            recorder.close();
            return mono;
        }
    }

    private static Method findExchangeMethod(Class<?> exchangeFnClass, Class<?> clientRequestClass)
            throws NoSuchMethodException {
        try {
            return exchangeFnClass.getMethod("exchange", clientRequestClass);
        } catch (NoSuchMethodException e) {
            for (Method m : exchangeFnClass.getMethods()) {
                if ("exchange".equals(m.getName()) && m.getParameterCount() == 1) {
                    return m;
                }
            }
            throw e;
        }
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> extractHeaders(Object headersObj) {
        Map<String, Object> result = new HashMap<>();
        if (headersObj instanceof Map<?, ?> map) {
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                Object val = entry.getValue();
                if (val instanceof List<?> list) {
                    result.put(String.valueOf(entry.getKey()), list.isEmpty() ? "" : list.get(0));
                } else {
                    result.put(String.valueOf(entry.getKey()), val);
                }
            }
        }
        return result;
    }
}
