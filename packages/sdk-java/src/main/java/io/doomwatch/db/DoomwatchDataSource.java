package io.doomwatch.db;

import io.doomwatch.context.DoomwatchContext;
import io.doomwatch.exporter.DoomwatchExporter;
import io.doomwatch.model.*;
import io.doomwatch.w3c.W3CTraceContext;

import javax.sql.DataSource;
import java.io.PrintWriter;
import java.lang.reflect.InvocationHandler;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.sql.*;
import java.util.Locale;
import java.util.logging.Logger;

/**
 * JDBC DataSource proxy wrapper that automatically captures SQL query spans
 * across PreparedStatement, Statement, and CallableStatement executions.
 */
public class DoomwatchDataSource implements DataSource {

    private final DataSource delegate;
    private final String serviceName;
    private final DoomwatchExporter exporter;
    private final String systemOverride;
    private final int maxStatementBytes;
    private final String runtime;

    public DoomwatchDataSource(
            DataSource delegate,
            String serviceName,
            DoomwatchExporter exporter,
            String systemOverride,
            int maxStatementBytes
    ) {
        this.delegate = ObjectsRequireNonNull(delegate, "delegate DataSource must not be null");
        this.serviceName = serviceName != null ? serviceName : "java-service";
        this.exporter = exporter;
        this.systemOverride = systemOverride;
        this.maxStatementBytes = maxStatementBytes > 0 ? maxStatementBytes : 2048;
        this.runtime = "java-" + System.getProperty("java.version");
    }

    public DoomwatchDataSource(DataSource delegate, String serviceName, DoomwatchExporter exporter) {
        this(delegate, serviceName, exporter, null, 2048);
    }

    /**
     * Wraps the DataSource only when database instrumentation is enabled.
     * When disabled, returns the raw delegate directly for zero overhead.
     */
    public static DataSource wrap(
            DataSource delegate,
            String serviceName,
            DoomwatchExporter exporter,
            DatabaseInstrumentationConfig dbConfig
    ) {
        if (delegate == null) return null;
        if (delegate instanceof DoomwatchDataSource) return delegate;
        if (dbConfig != null && !dbConfig.isEnabled()) {
            return delegate;
        }
        int maxBytes = dbConfig != null ? dbConfig.getMaxStatementBytes() : 2048;
        return new DoomwatchDataSource(delegate, serviceName, exporter, null, maxBytes);
    }

    private static <T> T ObjectsRequireNonNull(T obj, String msg) {
        if (obj == null) throw new IllegalArgumentException(msg);
        return obj;
    }

    @Override
    public Connection getConnection() throws SQLException {
        return wrapConnection(delegate.getConnection());
    }

    @Override
    public Connection getConnection(String username, String password) throws SQLException {
        return wrapConnection(delegate.getConnection(username, password));
    }

    private Connection wrapConnection(Connection rawConn) {
        if (rawConn == null) return null;
        String detectedSystem = systemOverride != null ? systemOverride : detectSystem(rawConn);
        String dbName = detectDatabaseName(rawConn);
        return (Connection) Proxy.newProxyInstance(
                Connection.class.getClassLoader(),
                new Class<?>[]{Connection.class},
                new ConnectionInvocationHandler(rawConn, detectedSystem, dbName)
        );
    }

    private static String detectSystem(Connection conn) {
        try {
            DatabaseMetaData meta = conn.getMetaData();
            if (meta != null && meta.getURL() != null) {
                String url = meta.getURL().toLowerCase(Locale.ROOT);
                if (url.contains("mysql") || url.contains("mariadb")) return "mysql";
                if (url.contains("postgresql") || url.contains("postgres")) return "postgresql";
            }
        } catch (Throwable ignored) {
            // Fail-open
        }
        return "postgresql";
    }

    private static String detectDatabaseName(Connection conn) {
        try {
            String catalog = conn.getCatalog();
            if (catalog != null && !catalog.isEmpty()) return catalog;
        } catch (Throwable ignored) {
            // Fail-open
        }
        return null;
    }

    private final class ConnectionInvocationHandler implements InvocationHandler {
        private final Connection target;
        private final String system;
        private final String dbName;

        ConnectionInvocationHandler(Connection target, String system, String dbName) {
            this.target = target;
            this.system = system;
            this.dbName = dbName;
        }

        @Override
        public Object invoke(Object proxy, Method method, Object[] args) throws Throwable {
            Object result;
            try {
                if (!method.canAccess(target)) {
                    method.trySetAccessible();
                }
                result = method.invoke(target, args);
            } catch (InvocationTargetException ite) {
                throw ite.getTargetException();
            }

            String name = method.getName();
            if (result instanceof CallableStatement) {
                String sql = (args != null && args.length > 0 && args[0] instanceof String) ? (String) args[0] : "";
                return wrapStatement(CallableStatement.class, result, sql, system, dbName);
            }
            if (result instanceof PreparedStatement) {
                String sql = (args != null && args.length > 0 && args[0] instanceof String) ? (String) args[0] : "";
                return wrapStatement(PreparedStatement.class, result, sql, system, dbName);
            }
            if ("createStatement".equals(name) && result instanceof Statement) {
                return wrapStatement(Statement.class, result, "", system, dbName);
            }
            return result;
        }
    }

    private Object wrapStatement(Class<?> iface, Object target, String initialSql, String system, String dbName) {
        return Proxy.newProxyInstance(
                iface.getClassLoader(),
                new Class<?>[]{iface},
                new StatementInvocationHandler(target, initialSql, system, dbName)
        );
    }

    private final class StatementInvocationHandler implements InvocationHandler {
        private final Object target;
        private final String initialSql;
        private final String system;
        private final String dbName;

        StatementInvocationHandler(Object target, String initialSql, String system, String dbName) {
            this.target = target;
            this.initialSql = initialSql;
            this.system = system;
            this.dbName = dbName;
        }

        @Override
        public Object invoke(Object proxy, Method method, Object[] args) throws Throwable {
            String methodName = method.getName();
            boolean isExec = "execute".equals(methodName)
                    || "executeQuery".equals(methodName)
                    || "executeUpdate".equals(methodName)
                    || "executeLargeUpdate".equals(methodName)
                    || "executeBatch".equals(methodName);

            if (!isExec) {
                try {
                    if (!method.canAccess(target)) {
                        method.trySetAccessible();
                    }
                    return method.invoke(target, args);
                } catch (InvocationTargetException ite) {
                    throw ite.getTargetException();
                }
            }

            String sql = (args != null && args.length > 0 && args[0] instanceof String)
                    ? (String) args[0]
                    : initialSql;

            TraceContext activeCtx = DoomwatchContext.getActiveTraceContext();
            Span parentSpan = DoomwatchContext.getActiveSpan();
            String traceId = activeCtx != null ? activeCtx.getTraceId() : W3CTraceContext.generateTraceId();
            String parentSpanId = parentSpan != null
                    ? parentSpan.getSpanId()
                    : (activeCtx != null ? activeCtx.getSpanId() : null);
            String childSpanId = W3CTraceContext.generateSpanId();
            long startTime = System.currentTimeMillis();

            Throwable caught = null;
            Object result = null;
            try {
                if (!method.canAccess(target)) {
                    method.trySetAccessible();
                }
                result = method.invoke(target, args);
                return result;
            } catch (InvocationTargetException ite) {
                caught = ite.getTargetException();
                throw caught;
            } catch (Throwable t) {
                caught = t;
                throw t;
            } finally {
                recordSpan(sql, system, dbName, startTime, traceId, parentSpanId, childSpanId, result, caught);
            }
        }
    }

    private void recordSpan(
            String sql,
            String system,
            String dbName,
            long startTime,
            String traceId,
            String parentSpanId,
            String childSpanId,
            Object result,
            Throwable error
    ) {
        try {
            if (exporter == null) return;
            long endTime = System.currentTimeMillis();
            long durationMs = Math.max(0, endTime - startTime);
            QuerySanitizer.SqlSanitizeResult sanitized = QuerySanitizer.sanitizeSqlQuery(sql, maxStatementBytes);

            Span span = new Span();
            span.setTraceId(traceId);
            span.setSpanId(childSpanId);
            span.setParentSpanId(parentSpanId);
            span.setServiceName(serviceName);
            span.setRuntime(runtime);
            span.setSpanKind(SpanKind.CLIENT);
            span.setName(system + ": " + sanitized.getOperation()
                    + (sanitized.getTable() != null ? " " + sanitized.getTable() : ""));
            span.setStartTimeUnixMs(startTime);
            span.setEndTimeUnixMs(endTime);
            span.setDurationMs(durationMs);

            DatabaseData db = new DatabaseData(system, sanitized.getStatement());
            db.setName(dbName);
            db.setOperation(sanitized.getOperation());
            db.setCollectionOrTable(sanitized.getTable());
            if (result instanceof Number) {
                db.setRowsAffected(((Number) result).intValue());
            } else if (result instanceof int[]) {
                int sum = 0;
                for (int count : (int[]) result) {
                    if (count > 0) sum += count;
                }
                db.setRowsAffected(sum);
            }
            span.setDb(db);

            if (error != null) {
                span.setError(SpanError.fromThrowable(error));
            }
            exporter.enqueue(span);
        } catch (Throwable ignored) {
            // Fail-open: never impact host JDBC query
        }
    }

    @Override
    public PrintWriter getLogWriter() throws SQLException { return delegate.getLogWriter(); }

    @Override
    public void setLogWriter(PrintWriter out) throws SQLException { delegate.setLogWriter(out); }

    @Override
    public void setLoginTimeout(int seconds) throws SQLException { delegate.setLoginTimeout(seconds); }

    @Override
    public int getLoginTimeout() throws SQLException { return delegate.getLoginTimeout(); }

    @Override
    public Logger getParentLogger() throws SQLFeatureNotSupportedException { return delegate.getParentLogger(); }

    @Override
    public <T> T unwrap(Class<T> iface) throws SQLException {
        if (iface.isInstance(this)) return iface.cast(this);
        return delegate.unwrap(iface);
    }

    @Override
    public boolean isWrapperFor(Class<?> iface) throws SQLException {
        return iface.isInstance(this) || delegate.isWrapperFor(iface);
    }
}
