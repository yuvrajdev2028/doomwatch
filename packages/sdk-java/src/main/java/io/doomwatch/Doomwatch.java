package io.doomwatch;

import io.doomwatch.context.DoomwatchContext;
import io.doomwatch.context.TraceScope;
import io.doomwatch.db.DatabaseInstrumentationConfig;
import io.doomwatch.db.DoomwatchDataSource;
import io.doomwatch.db.DoomwatchMemcachedHelper;
import io.doomwatch.db.DoomwatchMongoCommandListener;
import io.doomwatch.db.DoomwatchRedisHelper;
import io.doomwatch.spring.DoomwatchDataSourceBeanPostProcessor;
import io.doomwatch.exporter.DoomwatchExporter;
import io.doomwatch.model.Span;
import io.doomwatch.model.SpanKind;
import io.doomwatch.model.TraceContext;
import io.doomwatch.w3c.W3CTraceContext;

import javax.sql.DataSource;
import java.util.List;
import java.util.Map;
import java.util.logging.Logger;

public class Doomwatch {

    private static final Logger LOGGER = Logger.getLogger(Doomwatch.class.getName());
    private static volatile Doomwatch instance;

    private final DoomwatchConfig config;
    private final DoomwatchExporter exporter;
    private final String runtime;

    private Doomwatch(DoomwatchConfig config) {
        this.config = config;
        this.runtime = "java-" + System.getProperty("java.version");
        this.exporter = new DoomwatchExporter(
                config.getCollectorUrl(),
                config.getBatchIntervalMs(),
                config.getBatchSize(),
                config.getMaxQueueCapacity(),
                2,
                config.isDebug()
        );
        this.exporter.start();

        if (config.isDebug()) {
            LOGGER.info(String.format("[Doomwatch SDK] Initialized for service '%s' -> %s",
                    config.getServiceName(), config.getCollectorUrl()));
        }
    }

    public static synchronized Doomwatch init(DoomwatchConfig config) {
        if (instance == null) {
            instance = new Doomwatch(config);
        }
        return instance;
    }

    public static synchronized Doomwatch init(String serviceName) {
        return init(DoomwatchConfig.builder(serviceName).build());
    }

    public static Doomwatch getInstance() {
        return instance;
    }

    public DoomwatchConfig getConfig() {
        return config;
    }

    public DoomwatchExporter getExporter() {
        return exporter;
    }

    public static TraceContext getActiveTraceContext() {
        return DoomwatchContext.getActiveTraceContext();
    }

    public static Span getActiveSpan() {
        return DoomwatchContext.getActiveSpan();
    }

    /**
     * Starts an internal or custom span within the current trace context.
     * Use within a try-with-resources statement:
     * <pre>
     * try (TraceScope scope = Doomwatch.startSpan("processOrder")) {
     *     // business logic
     * }
     * </pre>
     */
    public static TraceScope startSpan(String name, SpanKind spanKind, Map<String, Object> metadata) {
        TraceContext activeCtx = getActiveTraceContext();
        Span activeSpan = getActiveSpan();

        String traceId = activeCtx != null ? activeCtx.getTraceId() : W3CTraceContext.generateTraceId();
        String childSpanId = W3CTraceContext.generateSpanId();
        String parentSpanId = activeSpan != null ? activeSpan.getSpanId() : (activeCtx != null ? activeCtx.getSpanId() : null);

        Doomwatch currentInstance = getInstance();
        String serviceName = currentInstance != null ? currentInstance.config.getServiceName() : "java-service";
        String runtime = currentInstance != null ? currentInstance.runtime : "java-" + System.getProperty("java.version");

        long startTime = System.currentTimeMillis();
        Span span = new Span();
        span.setTraceId(traceId);
        span.setSpanId(childSpanId);
        span.setParentSpanId(parentSpanId);
        span.setServiceName(serviceName);
        span.setRuntime(runtime);
        span.setSpanKind(spanKind != null ? spanKind : SpanKind.INTERNAL);
        span.setName(name);
        span.setStartTimeUnixMs(startTime);
        span.setMetadata(metadata);

        TraceContext newCtx = new TraceContext(
                traceId,
                childSpanId,
                parentSpanId,
                activeCtx != null ? activeCtx.getTraceFlags() : "01"
        );

        TraceScope parentScope = DoomwatchContext.withTraceContext(newCtx, span);

        return new TraceScope(activeCtx, activeSpan, span) {
            @Override
            public void close() {
                try {
                    long endTime = System.currentTimeMillis();
                    span.setEndTimeUnixMs(endTime);
                    span.setDurationMs(Math.max(0, endTime - startTime));

                    if (currentInstance != null && currentInstance.getExporter() != null) {
                        currentInstance.getExporter().enqueue(span);
                    }
                } finally {
                    parentScope.close();
                }
            }
        };
    }

    public static TraceScope startSpan(String name) {
        return startSpan(name, SpanKind.INTERNAL, null);
    }

    /**
     * Wraps a JDBC DataSource with automatic SQL query tracing.
     * Returns the raw DataSource unchanged when database instrumentation is disabled.
     */
    public static DataSource wrapDataSource(DataSource dataSource) {
        Doomwatch current = getInstance();
        if (current == null) return dataSource;
        DatabaseInstrumentationConfig dbCfg = current.config.getDatabaseConfig();
        if (!dbCfg.isEnabled() || (!dbCfg.isPostgres() && !dbCfg.isMysql())) {
            return dataSource;
        }
        return DoomwatchDataSource.wrap(
                dataSource,
                current.config.getServiceName(),
                current.exporter,
                dbCfg
        );
    }

    /**
     * Creates a MongoDB CommandListener wired to this Doomwatch instance.
     */
    public static DoomwatchMongoCommandListener mongoCommandListener() {
        Doomwatch current = getInstance();
        if (current == null) {
            return new DoomwatchMongoCommandListener("java-service", null, 2048, false);
        }
        DatabaseInstrumentationConfig dbCfg = current.config.getDatabaseConfig();
        return new DoomwatchMongoCommandListener(
                current.config.getServiceName(),
                current.exporter,
                dbCfg.getMaxStatementBytes(),
                dbCfg.isMongodb()
        );
    }

    /**
     * Wraps a Redis client interface (e.g. Jedis / Lettuce command interface) for automatic span tracing.
     */
    public static <I, T extends I> I wrapRedisClient(Class<I> iface, T target) {
        Doomwatch current = getInstance();
        if (current == null) return target;
        return DoomwatchRedisHelper.wrapClient(
                iface,
                target,
                current.config.getServiceName(),
                current.exporter,
                current.config.getDatabaseConfig()
        );
    }

    /**
     * Executes and traces a single Redis command block.
     */
    public static <T> T traceRedisCommand(
            String command,
            List<String> args,
            DoomwatchRedisHelper.CheckedSupplier<T> execution
    ) throws Exception {
        Doomwatch current = getInstance();
        if (current == null) return execution.get();
        DatabaseInstrumentationConfig dbCfg = current.config.getDatabaseConfig();
        return DoomwatchRedisHelper.traceCommand(
                command,
                args,
                current.config.getServiceName(),
                current.exporter,
                dbCfg.getMaxStatementBytes(),
                dbCfg.isRedis(),
                execution
        );
    }

    /**
     * Wraps a Memcached client interface for automatic span tracing.
     */
    public static <I, T extends I> I wrapMemcachedClient(Class<I> iface, T target) {
        Doomwatch current = getInstance();
        if (current == null) return target;
        return DoomwatchMemcachedHelper.wrapClient(
                iface,
                target,
                current.config.getServiceName(),
                current.exporter,
                current.config.getDatabaseConfig()
        );
    }

    /**
     * Executes and traces a single Memcached command block.
     */
    public static <T> T traceMemcachedCommand(
            String command,
            List<String> keys,
            DoomwatchMemcachedHelper.CheckedSupplier<T> execution
    ) throws Exception {
        Doomwatch current = getInstance();
        if (current == null) return execution.get();
        DatabaseInstrumentationConfig dbCfg = current.config.getDatabaseConfig();
        return DoomwatchMemcachedHelper.traceCommand(
                command,
                keys,
                current.config.getServiceName(),
                current.exporter,
                dbCfg.getMaxStatementBytes(),
                dbCfg.isMemcached(),
                execution
        );
    }

    /**
     * Returns a Spring BeanPostProcessor that automatically instruments DataSource beans.
     */
    public static DoomwatchDataSourceBeanPostProcessor dataSourceBeanPostProcessor() {
        return new DoomwatchDataSourceBeanPostProcessor();
    }

    public static void flush() {
        if (instance != null && instance.exporter != null) {
            instance.exporter.flush();
        }
    }

    public static synchronized void shutdown() {
        if (instance != null) {
            if (instance.exporter != null) {
                instance.exporter.shutdown();
            }
            DoomwatchContext.clear();
            instance = null;
        }
    }
}
