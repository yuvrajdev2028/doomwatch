package io.doomwatch;

import com.mongodb.ServerAddress;
import com.mongodb.connection.ClusterId;
import com.mongodb.connection.ConnectionDescription;
import com.mongodb.connection.ServerId;
import com.mongodb.event.CommandFailedEvent;
import com.mongodb.event.CommandStartedEvent;
import com.mongodb.event.CommandSucceededEvent;
import io.doomwatch.context.DoomwatchContext;
import io.doomwatch.context.TraceScope;
import io.doomwatch.db.*;
import io.doomwatch.exporter.DoomwatchExporter;
import io.doomwatch.model.Span;
import io.doomwatch.model.SpanKind;
import io.doomwatch.spring.DoomwatchDataSourceBeanPostProcessor;
import org.bson.BsonArray;
import org.bson.BsonDocument;
import org.bson.BsonInt32;
import org.bson.BsonString;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

import javax.sql.DataSource;
import java.lang.reflect.Proxy;
import java.sql.*;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.*;

class DatabaseInstrumentationTest {

    static class MockExporter extends DoomwatchExporter {
        final List<Span> spans = new ArrayList<>();

        MockExporter() {
            super("http://localhost:4000");
        }

        @Override
        public void start() {}

        @Override
        public void enqueue(Span span) {
            spans.add(span);
        }
    }

    public interface FakeRedisCommands {
        String get(String key);
        String set(String key, String value);
        String hset(String key, String field, String value);
    }

    public interface FakeMemcachedClient {
        Object get(String key);
        boolean set(String key, int exp, Object value);
    }

    @AfterEach
    void tearDown() {
        Doomwatch.shutdown();
        DoomwatchContext.clear();
    }

    @Test
    void testQuerySanitizerSqlMongoRedisAndTruncation() {
        String rawSql = "/* comment */ SELECT * FROM users WHERE email = 'alice@example.com' " +
                "AND age > 25 AND id = 550e8400-e29b-41d4-a716-446655440000 -- tail";
        QuerySanitizer.SqlSanitizeResult sqlRes = QuerySanitizer.sanitizeSqlQuery(rawSql, 2048);
        assertEquals("SELECT", sqlRes.getOperation());
        assertEquals("users", sqlRes.getTable());
        assertFalse(sqlRes.getStatement().contains("alice@example.com"));
        assertFalse(sqlRes.getStatement().contains("25"));
        assertFalse(sqlRes.getStatement().contains("550e8400"));
        assertFalse(sqlRes.getStatement().contains("comment"));
        assertTrue(sqlRes.getStatement().contains("email = ?"));

        QuerySanitizer.SqlSanitizeResult truncSql = QuerySanitizer.sanitizeSqlQuery(
                "SELECT * FROM items WHERE x = 'longvalue1234567890'", 20);
        assertTrue(truncSql.getStatement().endsWith("... [TRUNCATED]"));

        String mongoRaw = "{\"find\":\"orders\",\"filter\":{\"account_id\":\"acc-99\",\"balance\":{\"$gt\":500}}}";
        String mongoSan = QuerySanitizer.sanitizeMongoFilter(mongoRaw, 2048);
        assertFalse(mongoSan.contains("acc-99"));
        assertFalse(mongoSan.contains("500"));
        assertTrue(mongoSan.contains("\"$gt\":\"?\""));
        assertTrue(mongoSan.contains("\"account_id\":\"?\""));

        QuerySanitizer.RedisSanitizeResult setRes = QuerySanitizer.sanitizeRedisCommand(
                "SET", List.of("session:1", "secret-token", "EX", "3600"), 2048);
        assertEquals("SET", setRes.getOperation());
        assertEquals("session:1", setRes.getKey());
        assertFalse(setRes.getStatement().contains("secret-token"));
        assertEquals("SET session:1 [REDACTED] EX 3600", setRes.getStatement());

        QuerySanitizer.RedisSanitizeResult authRes = QuerySanitizer.sanitizeRedisCommand(
                "AUTH", List.of("redis-pass"), 2048);
        assertEquals("AUTH [REDACTED]", authRes.getStatement());
    }

    @Test
    void testConfigOptOutZeroOverheadReturnsRawObjects() {
        Doomwatch.init(DoomwatchConfig.builder("optout-java")
                .instrumentDatabase(false)
                .build());

        assertFalse(Doomwatch.getInstance().getConfig().isInstrumentDatabase());

        DataSource rawDs = (DataSource) Proxy.newProxyInstance(
                DataSource.class.getClassLoader(),
                new Class<?>[]{DataSource.class},
                (proxy, method, args) -> null
        );
        DataSource wrappedDs = Doomwatch.wrapDataSource(rawDs);
        assertSame(rawDs, wrappedDs);

        FakeRedisCommands rawRedis = new FakeRedisCommands() {
            @Override public String get(String key) { return null; }
            @Override public String set(String key, String value) { return "OK"; }
            @Override public String hset(String key, String field, String value) { return "1"; }
        };
        FakeRedisCommands wrappedRedis = Doomwatch.wrapRedisClient(FakeRedisCommands.class, rawRedis);
        assertSame(rawRedis, wrappedRedis);
    }

    @Test
    void testJdbcDataSourceProxySuccessAndErrorNesting() throws Exception {
        Doomwatch.init(DoomwatchConfig.builder("inventory-java")
                .instrumentDatabase(DatabaseInstrumentationConfig.builder()
                        .enabled(true)
                        .postgres(true)
                        .build())
                .build());

        MockExporter exporter = new MockExporter();

        DatabaseMetaData meta = (DatabaseMetaData) Proxy.newProxyInstance(
                DatabaseMetaData.class.getClassLoader(),
                new Class<?>[]{DatabaseMetaData.class},
                (p, m, a) -> "getURL".equals(m.getName()) ? "jdbc:postgresql://localhost:5432/inv" : null
        );

        PreparedStatement mockPs = (PreparedStatement) Proxy.newProxyInstance(
                PreparedStatement.class.getClassLoader(),
                new Class<?>[]{PreparedStatement.class},
                (p, m, a) -> {
                    if ("executeUpdate".equals(m.getName())) return 3;
                    if ("executeQuery".equals(m.getName())) {
                        throw new SQLException("relation does not exist", "42P01");
                    }
                    return null;
                }
        );

        Connection mockConn = (Connection) Proxy.newProxyInstance(
                Connection.class.getClassLoader(),
                new Class<?>[]{Connection.class},
                (p, m, a) -> {
                    if ("getMetaData".equals(m.getName())) return meta;
                    if ("getCatalog".equals(m.getName())) return "inventory_db";
                    if ("prepareStatement".equals(m.getName())) return mockPs;
                    return null;
                }
        );

        DataSource rawDs = (DataSource) Proxy.newProxyInstance(
                DataSource.class.getClassLoader(),
                new Class<?>[]{DataSource.class},
                (p, m, a) -> "getConnection".equals(m.getName()) ? mockConn : null
        );

        DataSource ds = DoomwatchDataSource.wrap(
                rawDs, "inventory-java", exporter, DatabaseInstrumentationConfig.defaults());
        assertTrue(ds instanceof DoomwatchDataSource);

        String traceId;
        String parentSpanId;
        try (TraceScope scope = Doomwatch.startSpan("POST /inventory", SpanKind.SERVER, null)) {
            traceId = scope.getSpan().getTraceId();
            parentSpanId = scope.getSpan().getSpanId();

            Connection conn = ds.getConnection();
            PreparedStatement ps1 = conn.prepareStatement("UPDATE stock SET qty = 10 WHERE sku = 'ABC-1'");
            int updated = ps1.executeUpdate();
            assertEquals(3, updated);

            PreparedStatement ps2 = conn.prepareStatement("SELECT * FROM missing_tbl WHERE id = 9");
            assertThrows(SQLException.class, ps2::executeQuery);
        }

        assertEquals(2, exporter.spans.size());
        Span updateSpan = exporter.spans.get(0);
        assertEquals(traceId, updateSpan.getTraceId());
        assertEquals(parentSpanId, updateSpan.getParentSpanId());
        assertEquals(SpanKind.CLIENT, updateSpan.getSpanKind());
        assertEquals("postgresql", updateSpan.getDb().getSystem());
        assertEquals("inventory_db", updateSpan.getDb().getName());
        assertEquals("UPDATE", updateSpan.getDb().getOperation());
        assertEquals("stock", updateSpan.getDb().getCollectionOrTable());
        assertEquals(3, updateSpan.getDb().getRowsAffected());
        assertFalse(updateSpan.getDb().getStatement().contains("ABC-1"));
        assertFalse(updateSpan.getDb().getStatement().contains("10"));
        assertNull(updateSpan.getError());

        Span errSpan = exporter.spans.get(1);
        assertNotNull(errSpan.getError());
        assertTrue(errSpan.getError().getMessage().contains("relation does not exist"));
    }

    @Test
    void testMongoCommandListener() {
        MockExporter exporter = new MockExporter();
        Doomwatch.init(DoomwatchConfig.builder("catalog-java").build());
        DoomwatchMongoCommandListener listener = new DoomwatchMongoCommandListener("catalog-java", exporter);

        ConnectionDescription connDesc = new ConnectionDescription(
                new ServerId(new ClusterId(), new ServerAddress("localhost", 27017)));

        String traceId;
        String parentSpanId;
        try (TraceScope scope = Doomwatch.startSpan("GET /items", SpanKind.SERVER, null)) {
            traceId = scope.getSpan().getTraceId();
            parentSpanId = scope.getSpan().getSpanId();

            BsonDocument cmd = new BsonDocument()
                    .append("find", new BsonString("items"))
                    .append("filter", new BsonDocument("sku", new BsonString("SKU-999")));

            listener.commandStarted(new CommandStartedEvent(
                    null, 1L, 42, connDesc, "shop_db", "find", cmd));

            BsonDocument reply = new BsonDocument()
                    .append("ok", new BsonInt32(1))
                    .append("cursor", new BsonDocument("firstBatch",
                            new BsonArray(List.of(new BsonDocument("_id", new BsonString("1"))))));

            listener.commandSucceeded(new CommandSucceededEvent(
                    null, 1L, 42, connDesc, "shop_db", "find", reply, TimeUnit.MILLISECONDS.toNanos(12)));

            BsonDocument insCmd = new BsonDocument().append("insert", new BsonString("items"));
            listener.commandStarted(new CommandStartedEvent(
                    null, 2L, 43, connDesc, "shop_db", "insert", insCmd));
            listener.commandFailed(new CommandFailedEvent(
                    null, 2L, 43, connDesc, "shop_db", "insert",
                    TimeUnit.MILLISECONDS.toNanos(4), new RuntimeException("DuplicateKey")));
        }

        assertEquals(2, exporter.spans.size());
        Span findSpan = exporter.spans.get(0);
        assertEquals(traceId, findSpan.getTraceId());
        assertEquals(parentSpanId, findSpan.getParentSpanId());
        assertEquals("mongodb", findSpan.getDb().getSystem());
        assertEquals("shop_db", findSpan.getDb().getName());
        assertEquals("items", findSpan.getDb().getCollectionOrTable());
        assertEquals(1, findSpan.getDb().getRowsAffected());
        assertFalse(findSpan.getDb().getStatement().contains("SKU-999"));
        assertTrue(findSpan.getDb().getStatement().contains("\"sku\":\"?\""));

        Span failSpan = exporter.spans.get(1);
        assertNotNull(failSpan.getError());
        assertEquals("DuplicateKey", failSpan.getError().getMessage());
    }

    @Test
    void testRedisProxyAndHelper() throws Exception {
        MockExporter exporter = new MockExporter();
        Doomwatch.init(DoomwatchConfig.builder("auth-java").build());

        FakeRedisCommands target = new FakeRedisCommands() {
            @Override
            public String get(String key) {
                return "session:hit".equals(key) ? "secret-session-value" : null;
            }

            @Override
            public String set(String key, String value) {
                return "OK";
            }

            @Override
            public String hset(String key, String field, String value) {
                return "1";
            }
        };

        FakeRedisCommands redis = DoomwatchRedisHelper.wrapClient(
                FakeRedisCommands.class, target, "auth-java", exporter, DatabaseInstrumentationConfig.defaults());

        try (TraceScope ignored = Doomwatch.startSpan("POST /login", SpanKind.SERVER, null)) {
            assertEquals("secret-session-value", redis.get("session:hit"));
            assertNull(redis.get("session:miss"));
            assertEquals("OK", redis.set("session:1", "my-password-value"));
        }

        assertEquals(3, exporter.spans.size());
        assertEquals(Boolean.TRUE, exporter.spans.get(0).getDb().getCacheHit());
        assertEquals(Boolean.FALSE, exporter.spans.get(1).getDb().getCacheHit());
        assertFalse(exporter.spans.get(2).getDb().getStatement().contains("my-password-value"));
        assertEquals("SET session:1 [REDACTED]", exporter.spans.get(2).getDb().getStatement());
    }

    @Test
    void testMemcachedProxyAndSanitizer() {
        QuerySanitizer.MemcachedSanitizeResult mcSet = QuerySanitizer.sanitizeMemcachedCommand(
                "set", List.of("profile:99"), 2048);
        assertEquals("SET", mcSet.getOperation());
        assertEquals("profile:99", mcSet.getKey());
        assertEquals("SET profile:99 [REDACTED]", mcSet.getStatement());

        MockExporter exporter = new MockExporter();
        Doomwatch.init(DoomwatchConfig.builder("cache-java").build());

        FakeMemcachedClient target = new FakeMemcachedClient() {
            @Override
            public Object get(String key) {
                return "item:hit".equals(key) ? "{\"ok\":true}" : null;
            }

            @Override
            public boolean set(String key, int exp, Object value) {
                return true;
            }
        };

        FakeMemcachedClient mc = DoomwatchMemcachedHelper.wrapClient(
                FakeMemcachedClient.class, target, "cache-java", exporter, DatabaseInstrumentationConfig.defaults());

        try (TraceScope ignored = Doomwatch.startSpan("GET /catalog", SpanKind.SERVER, null)) {
            assertNotNull(mc.get("item:hit"));
            assertNull(mc.get("item:miss"));
            assertTrue(mc.set("item:1", 300, "secret-payload"));
        }

        assertEquals(3, exporter.spans.size());
        assertEquals("memcached", exporter.spans.get(0).getDb().getSystem());
        assertEquals(Boolean.TRUE, exporter.spans.get(0).getDb().getCacheHit());
        assertEquals(Boolean.FALSE, exporter.spans.get(1).getDb().getCacheHit());
        assertEquals("SET item:1 [REDACTED]", exporter.spans.get(2).getDb().getStatement());
        assertFalse(exporter.spans.get(2).getDb().getStatement().contains("secret-payload"));
    }

    @Test
    void testSpringBeanPostProcessorWrapsDataSourceAndRespectsOptOut() {
        MockExporter exporter = new MockExporter();
        DataSource rawDs = (DataSource) Proxy.newProxyInstance(
                DataSource.class.getClassLoader(),
                new Class<?>[]{DataSource.class},
                (p, m, a) -> null
        );
        String nonDsBean = "regularServiceBean";

        DoomwatchDataSourceBeanPostProcessor enabledProcessor =
                new DoomwatchDataSourceBeanPostProcessor("spring-app", exporter, DatabaseInstrumentationConfig.defaults());
        assertSame(nonDsBean, enabledProcessor.postProcessAfterInitialization(nonDsBean, "svc"));
        Object wrapped = enabledProcessor.postProcessAfterInitialization(rawDs, "dataSource");
        assertTrue(wrapped instanceof DoomwatchDataSource);

        DoomwatchDataSourceBeanPostProcessor disabledProcessor =
                new DoomwatchDataSourceBeanPostProcessor("spring-app", exporter, DatabaseInstrumentationConfig.disabled());
        assertSame(rawDs, disabledProcessor.postProcessAfterInitialization(rawDs, "dataSource"));
    }
}
