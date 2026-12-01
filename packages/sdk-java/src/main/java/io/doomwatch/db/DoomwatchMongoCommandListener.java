package io.doomwatch.db;

import com.mongodb.event.CommandFailedEvent;
import com.mongodb.event.CommandListener;
import com.mongodb.event.CommandStartedEvent;
import com.mongodb.event.CommandSucceededEvent;
import io.doomwatch.context.DoomwatchContext;
import io.doomwatch.exporter.DoomwatchExporter;
import io.doomwatch.model.*;
import io.doomwatch.w3c.W3CTraceContext;
import org.bson.BsonDocument;
import org.bson.BsonValue;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;

/**
 * MongoDB Java Driver CommandListener that records sanitized MongoDB spans
 * nested under the active Doomwatch trace context.
 */
public class DoomwatchMongoCommandListener implements CommandListener {

    private static final class InFlightCommand {
        final long startTimeMs;
        final String traceId;
        final String parentSpanId;
        final String childSpanId;
        final String operation;
        final String collection;
        final String dbName;
        final String statement;

        InFlightCommand(
                long startTimeMs,
                String traceId,
                String parentSpanId,
                String childSpanId,
                String operation,
                String collection,
                String dbName,
                String statement
        ) {
            this.startTimeMs = startTimeMs;
            this.traceId = traceId;
            this.parentSpanId = parentSpanId;
            this.childSpanId = childSpanId;
            this.operation = operation;
            this.collection = collection;
            this.dbName = dbName;
            this.statement = statement;
        }
    }

    private final String serviceName;
    private final DoomwatchExporter exporter;
    private final int maxStatementBytes;
    private final boolean enabled;
    private final String runtime;
    private final Map<Integer, InFlightCommand> inFlight = new ConcurrentHashMap<>();

    public DoomwatchMongoCommandListener(
            String serviceName,
            DoomwatchExporter exporter,
            int maxStatementBytes,
            boolean enabled
    ) {
        this.serviceName = serviceName != null ? serviceName : "java-service";
        this.exporter = exporter;
        this.maxStatementBytes = maxStatementBytes > 0 ? maxStatementBytes : 2048;
        this.enabled = enabled;
        this.runtime = "java-" + System.getProperty("java.version");
    }

    public DoomwatchMongoCommandListener(String serviceName, DoomwatchExporter exporter) {
        this(serviceName, exporter, 2048, true);
    }

    @Override
    public void commandStarted(CommandStartedEvent event) {
        if (!enabled || event == null) return;
        try {
            TraceContext activeCtx = DoomwatchContext.getActiveTraceContext();
            Span parentSpan = DoomwatchContext.getActiveSpan();
            String traceId = activeCtx != null ? activeCtx.getTraceId() : W3CTraceContext.generateTraceId();
            String parentSpanId = parentSpan != null
                    ? parentSpan.getSpanId()
                    : (activeCtx != null ? activeCtx.getSpanId() : null);
            String childSpanId = W3CTraceContext.generateSpanId();

            String operation = event.getCommandName() != null ? event.getCommandName() : "command";
            String dbName = event.getDatabaseName();
            BsonDocument cmd = event.getCommand();

            String collection = extractCollection(cmd, operation, dbName);
            String rawJson = cmd != null ? cmd.toJson() : "{}";
            String sanitizedStatement = QuerySanitizer.sanitizeMongoFilter(rawJson, maxStatementBytes);

            inFlight.put(event.getRequestId(), new InFlightCommand(
                    System.currentTimeMillis(),
                    traceId,
                    parentSpanId,
                    childSpanId,
                    operation,
                    collection,
                    dbName,
                    sanitizedStatement
            ));
        } catch (Throwable ignored) {
            // Fail-open
        }
    }

    @Override
    public void commandSucceeded(CommandSucceededEvent event) {
        if (!enabled || event == null) return;
        try {
            InFlightCommand pending = inFlight.remove(event.getRequestId());
            if (pending == null || exporter == null) return;

            long elapsedMs = Math.max(0, event.getElapsedTime(TimeUnit.MILLISECONDS));
            long endTime = pending.startTimeMs + elapsedMs;

            Integer rowsAffected = extractRowsAffected(event.getResponse());

            Span span = new Span();
            span.setTraceId(pending.traceId);
            span.setSpanId(pending.childSpanId);
            span.setParentSpanId(pending.parentSpanId);
            span.setServiceName(serviceName);
            span.setRuntime(runtime);
            span.setSpanKind(SpanKind.CLIENT);
            span.setName("mongodb: " + pending.operation + " " + pending.collection);
            span.setStartTimeUnixMs(pending.startTimeMs);
            span.setEndTimeUnixMs(endTime);
            span.setDurationMs(elapsedMs);

            DatabaseData db = new DatabaseData("mongodb", pending.statement);
            db.setName(pending.dbName);
            db.setOperation(pending.operation);
            db.setCollectionOrTable(pending.collection);
            db.setRowsAffected(rowsAffected);
            span.setDb(db);

            exporter.enqueue(span);
        } catch (Throwable ignored) {
            // Fail-open
        }
    }

    @Override
    public void commandFailed(CommandFailedEvent event) {
        if (!enabled || event == null) return;
        try {
            InFlightCommand pending = inFlight.remove(event.getRequestId());
            if (pending == null || exporter == null) return;

            long elapsedMs = Math.max(0, event.getElapsedTime(TimeUnit.MILLISECONDS));
            long endTime = pending.startTimeMs + elapsedMs;

            Span span = new Span();
            span.setTraceId(pending.traceId);
            span.setSpanId(pending.childSpanId);
            span.setParentSpanId(pending.parentSpanId);
            span.setServiceName(serviceName);
            span.setRuntime(runtime);
            span.setSpanKind(SpanKind.CLIENT);
            span.setName("mongodb: " + pending.operation + " " + pending.collection);
            span.setStartTimeUnixMs(pending.startTimeMs);
            span.setEndTimeUnixMs(endTime);
            span.setDurationMs(elapsedMs);

            DatabaseData db = new DatabaseData("mongodb", pending.statement);
            db.setName(pending.dbName);
            db.setOperation(pending.operation);
            db.setCollectionOrTable(pending.collection);
            span.setDb(db);

            if (event.getThrowable() != null) {
                span.setError(SpanError.fromThrowable(event.getThrowable()));
            }
            exporter.enqueue(span);
        } catch (Throwable ignored) {
            // Fail-open
        }
    }

    private static String extractCollection(BsonDocument cmd, String operation, String dbName) {
        if (cmd != null) {
            BsonValue target = cmd.get(operation);
            if (target != null && target.isString()) {
                return target.asString().getValue();
            }
            BsonValue coll = cmd.get("collection");
            if (coll != null && coll.isString()) {
                return coll.asString().getValue();
            }
        }
        return dbName != null ? dbName : "unknown";
    }

    private static Integer extractRowsAffected(BsonDocument reply) {
        if (reply == null) return null;
        if (reply.containsKey("n") && reply.get("n").isNumber()) {
            return reply.get("n").asNumber().intValue();
        }
        if (reply.containsKey("nModified") && reply.get("nModified").isNumber()) {
            return reply.get("nModified").asNumber().intValue();
        }
        if (reply.containsKey("cursor") && reply.get("cursor").isDocument()) {
            BsonDocument cursor = reply.get("cursor").asDocument();
            if (cursor.containsKey("firstBatch") && cursor.get("firstBatch").isArray()) {
                return cursor.get("firstBatch").asArray().size();
            }
        }
        return null;
    }
}
