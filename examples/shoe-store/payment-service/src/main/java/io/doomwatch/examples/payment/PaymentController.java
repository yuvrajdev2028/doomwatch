package io.doomwatch.examples.payment;

import io.doomwatch.Doomwatch;
import io.doomwatch.context.DoomwatchContext;
import io.doomwatch.context.TraceScope;
import io.doomwatch.model.Span;
import io.doomwatch.model.SpanKind;
import io.doomwatch.model.TraceContext;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.client.RestTemplate;

import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;

@RestController
public class PaymentController {

    private final JdbcTemplate jdbcTemplate;
    private final RestTemplate restTemplate;
    private final String orderServiceUrl;

    public PaymentController(
            JdbcTemplate jdbcTemplate,
            RestTemplate restTemplate,
            @Value("${order-service.url:http://localhost:4105}") String orderServiceUrl
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.restTemplate = restTemplate;
        this.orderServiceUrl = orderServiceUrl;
    }

    @GetMapping("/health")
    public Map<String, Object> health() {
        return Map.of("status", "ok", "service", "payment-service", "runtime", "java-spring-boot");
    }

    @PostMapping("/payments/fraud-check")
    public Map<String, Object> fraudCheck(@RequestBody Map<String, Object> body) {
        double amount = ((Number) body.getOrDefault("amount", 0)).doubleValue();
        String orderId = String.valueOf(body.getOrDefault("orderId", "ord-unknown"));
        int score = scoreRisk(orderId, amount);
        return Map.of("orderId", orderId, "fraudScore", score, "approved", score < 85);
    }

    @PostMapping("/payments/charge")
    public ResponseEntity<Map<String, Object>> charge(@RequestBody Map<String, Object> body) {
        String orderId = String.valueOf(body.getOrDefault("orderId", "ord-unknown"));
        double amount = ((Number) body.getOrDefault("amount", 0)).doubleValue();
        String currency = String.valueOf(body.getOrDefault("currency", "USD"));
        boolean simulateDecline = Boolean.TRUE.equals(body.get("simulateDecline"));
        boolean simulateTimeout = Boolean.TRUE.equals(body.get("simulateGatewayTimeout"));
        boolean sendAsyncAudit = Boolean.TRUE.equals(body.get("asyncReceiptAudit"));

        int fraudScore = scoreRisk(orderId, amount);
        String txnId = "txn-" + System.currentTimeMillis();

        if (simulateTimeout) {
            try {
                Thread.sleep(120);
            } catch (InterruptedException ignored) {
                Thread.currentThread().interrupt();
            }
            return ResponseEntity.status(HttpStatus.GATEWAY_TIMEOUT).body(Map.of(
                    "error", "Payment processor gateway timed out",
                    "orderId", orderId,
                    "status", "TIMEOUT"
            ));
        }

        if (simulateDecline || amount > 5000.0 || fraudScore >= 85) {
            jdbcTemplate.update(
                    "INSERT INTO payments (transaction_id, order_id, amount, currency, status, fraud_score) VALUES (?, ?, ?, ?, ?, ?)",
                    txnId, orderId, amount, currency, "DECLINED", fraudScore
            );
            return ResponseEntity.status(HttpStatus.PAYMENT_REQUIRED).body(Map.of(
                    "transactionId", txnId,
                    "orderId", orderId,
                    "status", "DECLINED",
                    "fraudScore", fraudScore,
                    "error", "Card declined by issuer"
            ));
        }

        jdbcTemplate.update(
                "INSERT INTO payments (transaction_id, order_id, amount, currency, status, fraud_score) VALUES (?, ?, ?, ?, ?, ?)",
                txnId, orderId, amount, currency, "CAPTURED", fraudScore
        );

        if (sendAsyncAudit) {
            // Propagate ThreadLocal TraceContext explicitly to async background thread
            TraceContext capturedCtx = DoomwatchContext.getActiveTraceContext();
            Span capturedSpan = DoomwatchContext.getActiveSpan();
            CompletableFuture.runAsync(() -> {
                try (TraceScope ignored = DoomwatchContext.withTraceContext(capturedCtx, capturedSpan)) {
                    Thread.sleep(80);
                    try (TraceScope auditScope = Doomwatch.startSpan("async_settlement_receipt", SpanKind.INTERNAL, Map.of("transactionId", txnId, "orderId", orderId))) {
                        restTemplate.postForObject(
                                orderServiceUrl + "/orders/" + orderId + "/status",
                                Map.of("status", "PAYMENT_SETTLED", "transactionId", txnId),
                                Map.class
                        );
                    }
                } catch (Exception ignoredEx) {
                    // Best-effort async audit webhook
                }
            });
        }

        return ResponseEntity.ok(Map.of(
                "transactionId", txnId,
                "orderId", orderId,
                "amount", amount,
                "currency", currency,
                "status", "CAPTURED",
                "fraudScore", fraudScore
        ));
    }

    @PostMapping("/payments/refund")
    public ResponseEntity<Map<String, Object>> refund(@RequestBody Map<String, Object> body) {
        String orderId = String.valueOf(body.getOrDefault("orderId", ""));
        int updated = jdbcTemplate.update("UPDATE payments SET status = 'REFUNDED' WHERE order_id = ?", orderId);
        if (updated == 0) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("error", "No payment found for order " + orderId));
        }
        return ResponseEntity.ok(Map.of("orderId", orderId, "status", "REFUNDED"));
    }

    @GetMapping("/payments/{orderId}")
    public ResponseEntity<Map<String, Object>> getPayment(@PathVariable String orderId) {
        List<Map<String, Object>> rows = jdbcTemplate.queryForList(
                "SELECT transaction_id, order_id, amount, currency, status, fraud_score FROM payments WHERE order_id = ?",
                orderId
        );
        if (rows.isEmpty()) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("error", "Payment not found"));
        }
        return ResponseEntity.ok(Map.of("orderId", orderId, "payments", rows));
    }

    private int scoreRisk(String orderId, double amount) {
        try (TraceScope ignored = Doomwatch.startSpan("fraud_scoring", SpanKind.INTERNAL, Map.of("orderId", orderId, "amount", amount, "model", "risk-v2"))) {
            return amount > 1500 ? 42 : 12;
        }
    }
}
