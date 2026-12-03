# Doomwatch Java SDK

Official Java / JVM SDK and Spring Boot Starter for the **Doomwatch** distributed tracing and observability platform.

## Features

* **Zero-Touch Context Propagation**: Automatic ambient context management backed by `ThreadLocal` (`DoomwatchContext`).
* **W3C Trace Context Compliant**: Fully compliant with W3C `traceparent` (`00-{trace_id}-{span_id}-{flags}`) with automatic fallback to legacy `x-tracing-id`.
* **Zero-Code Spring Boot Starter (`doomwatch-spring-boot-starter`)**: Auto-configures `DoomwatchConfig`, `DoomwatchExporter`, `DoomwatchServletFilter`, `DoomwatchHandlerInterceptor`, `RestTemplate`, `WebClient.Builder`, `DoomwatchApacheHttpClientInterceptor`, and `DataSource` wrapping (`DoomwatchDataSourceBeanPostProcessor`).
* **Framework & HTTP Client Integrations**:
  * **Jakarta / Spring Boot Filter (`DoomwatchServletFilter`)**: Intercepts incoming HTTP requests, records `SERVER` spans, and injects continuation headers into responses.
  * **Spring MVC Interceptor (`DoomwatchHandlerInterceptor`)**: Enriches `SERVER` spans with resolved route templates or traces standalone Spring MVC handlers.
  * **Spring `RestTemplate` (`DoomwatchRestTemplateInterceptor`)**: Automatically injects trace headers and records `CLIENT` spans.
  * **Spring WebFlux `WebClient` (`DoomwatchWebClientFilter`)**: Reflective `ExchangeFilterFunction` bridge via `DoomwatchWebClientFilter.instrumentBuilder(...)`.
  * **Apache HttpClient 5 (`DoomwatchApacheHttpClientInterceptor`)**: `ExecChainHandler` for automatic outgoing trace propagation and `CLIENT` spans.
  * **Java 11+ `HttpClient` (`DoomwatchHttpClientHelper`)**: Helper for standard `java.net.http.HttpClient` requests.
* **Database & Cache Auto-Instrumentation**:
  * **JDBC (`DoomwatchDataSource` / `DoomwatchDataSourceBeanPostProcessor`)**: SQL query parameterization, duration, and `rows_affected` for PostgreSQL and MySQL.
  * **MongoDB (`DoomwatchMongoCommandListener`)**: Sanitized BSON command listener for MongoDB Java Driver.
  * **Redis (`DoomwatchRedisHelper`) & Memcached (`DoomwatchMemcachedHelper`)**: Proxy wrappers and command helpers with cache hit/miss and value redaction.
  * **Config-Driven Control**: Toggle globally with `instrumentDatabase(false)` / `DOOMWATCH_INSTRUMENT_DATABASE=false` or per-driver via `DatabaseInstrumentationConfig`.
* **Data Sanitization & Redaction**: Built-in recursive redaction of sensitive credentials (`password`, `authorization`, `token`, `secret`, `api_key`, `cookie`, `credit_card`) and byte truncation.
* **Non-Blocking Fail-Open Exporter**: Background daemon thread that batches and flushes spans asynchronously via built-in `java.net.http.HttpClient` without slowing down or crashing your application.

---

## Installation

### Option 1: Spring Boot Starter (Recommended for Spring Boot 3)

Add to your `pom.xml`:

```xml
<dependency>
    <groupId>io.doomwatch</groupId>
    <artifactId>doomwatch-spring-boot-starter</artifactId>
    <version>0.1.0</version>
</dependency>
```

Configure in `application.yml` (zero Java code required):

```yaml
spring:
  application:
    name: order-service

doomwatch:
  collector-url: http://localhost:4000
  environment: development
  database:
    enabled: true
    postgres: true
    mysql: true
    mongodb: true
    redis: true
    memcached: true
    max-statement-bytes: 2048
```

### Option 2: Core Java SDK (`doomwatch-java`)

Add to your `pom.xml`:

```xml
<dependency>
    <groupId>io.doomwatch</groupId>
    <artifactId>doomwatch-java</artifactId>
    <version>0.1.0</version>
</dependency>
```

Or Gradle:

```groovy
implementation 'io.doomwatch:doomwatch-java:0.1.0'
```

---

## Manual / Programmatic Quickstart

### 1. Initialize Doomwatch

```java
import io.doomwatch.Doomwatch;
import io.doomwatch.DoomwatchConfig;
import io.doomwatch.db.DatabaseInstrumentationConfig;

Doomwatch.init(DoomwatchConfig.builder("order-service")
    .collectorUrl("http://localhost:4000")
    .instrumentDatabase(DatabaseInstrumentationConfig.builder()
        .postgres(true)
        .redis(true)
        .build())
    .build());
```

### 2. Servlet Filter & Spring MVC Interceptor

```java
import io.doomwatch.Doomwatch;
import io.doomwatch.servlet.DoomwatchServletFilter;
import io.doomwatch.spring.DoomwatchHandlerInterceptor;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

@Configuration
public class TracingConfig implements WebMvcConfigurer {

    @Bean
    public FilterRegistrationBean<DoomwatchServletFilter> doomwatchFilter() {
        FilterRegistrationBean<DoomwatchServletFilter> reg = new FilterRegistrationBean<>();
        reg.setFilter(new DoomwatchServletFilter("order-service", Doomwatch.getInstance().getExporter()));
        reg.addUrlPatterns("/*");
        reg.setOrder(1);
        return reg;
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(new DoomwatchHandlerInterceptor("order-service", Doomwatch.getInstance().getExporter()));
    }
}
```

### 3. Outgoing HTTP Clients

* **`RestTemplate`**:
  ```java
  RestTemplate restTemplate = new RestTemplate();
  restTemplate.getInterceptors().add(
      new DoomwatchRestTemplateInterceptor("order-service", Doomwatch.getInstance().getExporter())
  );
  ```
* **Spring `WebClient`**:
  ```java
  WebClient.Builder builder = WebClient.builder();
  DoomwatchWebClientFilter.instrumentBuilder(
      builder,
      "order-service",
      Doomwatch.getInstance().getExporter(),
      4096,
      List.of()
  );
  ```
* **Apache HttpClient 5**:
  ```java
  CloseableHttpClient client = HttpClients.custom()
      .addExecInterceptorFirst(
          "doomwatch",
          new DoomwatchApacheHttpClientInterceptor("order-service", Doomwatch.getInstance().getExporter())
      )
      .build();
  ```

### 4. Database & Cache Instrumentation

```java
// JDBC DataSource
DataSource tracedDataSource = Doomwatch.wrapDataSource(rawDataSource);

// MongoDB Java Driver
MongoClientSettings settings = MongoClientSettings.builder()
    .addCommandListener(Doomwatch.mongoCommandListener())
    .build();

// Redis / Memcached interface proxy or block helper
String value = Doomwatch.traceRedisCommand("GET", List.of("session:123"), () -> jedis.get("session:123"));
Object cached = Doomwatch.traceMemcachedCommand("GET", List.of("user:42"), () -> memcached.get("user:42"));
```

### 5. Manual Span Tracking

```java
import io.doomwatch.Doomwatch;
import io.doomwatch.context.TraceScope;
import io.doomwatch.model.SpanKind;
import java.util.Map;

try (TraceScope scope = Doomwatch.startSpan("processOrderPayment", SpanKind.INTERNAL, Map.of("currency", "USD"))) {
    // Execute business logic
    paymentGateway.charge(order);
}
```

---

## Running Tests

From `packages/sdk-java`:

```bash
mvn -f reactor-pom.xml test
```
