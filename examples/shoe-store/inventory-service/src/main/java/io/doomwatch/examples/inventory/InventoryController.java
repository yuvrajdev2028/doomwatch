package io.doomwatch.examples.inventory;

import io.doomwatch.Doomwatch;
import io.doomwatch.context.TraceScope;
import io.doomwatch.model.SpanKind;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;

import java.util.*;

@RestController
public class InventoryController {

    private final JdbcTemplate jdbcTemplate;

    public InventoryController(JdbcTemplate jdbcTemplate) {
        this.jdbcTemplate = jdbcTemplate;
    }

    @GetMapping("/health")
    public Map<String, Object> health() {
        return Map.of("status", "ok", "service", "inventory-service", "runtime", "java-spring-boot");
    }

    @GetMapping("/inventory/{shoeId}")
    public Map<String, Object> getStock(@PathVariable String shoeId) {
        List<Map<String, Object>> rows = jdbcTemplate.queryForList(
                "SELECT sku, shoe_id, size, qty, reserved FROM inventory WHERE shoe_id = ? ORDER BY size ASC",
                shoeId
        );
        return Map.of("shoeId", shoeId, "sizes", rows);
    }

    @PostMapping("/inventory/check")
    public Map<String, Object> checkAvailability(@RequestBody Map<String, Object> body) {
        List<Map<String, Object>> items = castItems(body.get("items"));
        List<Map<String, Object>> results = new ArrayList<>();
        boolean allAvailable = true;

        try (TraceScope ignored = Doomwatch.startSpan("check_warehouse_stock", SpanKind.INTERNAL, Map.of("itemCount", items.size()))) {
            for (Map<String, Object> item : items) {
                String shoeId = String.valueOf(item.getOrDefault("shoeId", ""));
                String size = String.valueOf(item.getOrDefault("size", "US 10"));
                int requested = ((Number) item.getOrDefault("quantity", 1)).intValue();

                List<Map<String, Object>> rows = jdbcTemplate.queryForList(
                        "SELECT sku, qty FROM inventory WHERE shoe_id = ? AND size = ?",
                        shoeId, size
                );
                int available = rows.isEmpty() ? 0 : ((Number) rows.get(0).get("qty")).intValue();
                boolean ok = available >= requested;
                if (!ok) {
                    allAvailable = false;
                }
                results.add(Map.of(
                        "shoeId", shoeId,
                        "size", size,
                        "requested", requested,
                        "available", available,
                        "inStock", ok
                ));
            }
        }

        return Map.of("allAvailable", allAvailable, "items", results);
    }

    @PostMapping("/inventory/reserve")
    public ResponseEntity<Map<String, Object>> reserve(@RequestBody Map<String, Object> body) {
        boolean forceOutOfStock = Boolean.TRUE.equals(body.get("forceOutOfStock"));
        List<Map<String, Object>> items = castItems(body.get("items"));
        String orderId = String.valueOf(body.getOrDefault("orderId", "ord-unknown"));

        try (TraceScope ignored = Doomwatch.startSpan("reserve_inventory_batch", SpanKind.INTERNAL, Map.of("orderId", orderId, "itemCount", items.size()))) {
            if (forceOutOfStock) {
                return ResponseEntity.status(HttpStatus.CONFLICT).body(Map.of(
                        "reserved", false,
                        "error", "Simulated warehouse out-of-stock condition",
                        "orderId", orderId
                ));
            }

            for (Map<String, Object> item : items) {
                String shoeId = String.valueOf(item.getOrDefault("shoeId", ""));
                String size = String.valueOf(item.getOrDefault("size", "US 10"));
                int qty = ((Number) item.getOrDefault("quantity", 1)).intValue();

                int updated = jdbcTemplate.update(
                        "UPDATE inventory SET qty = qty - ?, reserved = reserved + ? WHERE shoe_id = ? AND size = ? AND qty >= ?",
                        qty, qty, shoeId, size, qty
                );
                if (updated == 0) {
                    return ResponseEntity.status(HttpStatus.CONFLICT).body(Map.of(
                            "reserved", false,
                            "error", "Insufficient stock for " + shoeId + " (" + size + ")",
                            "shoeId", shoeId,
                            "size", size
                    ));
                }
            }

            return ResponseEntity.ok(Map.of(
                    "reserved", true,
                    "orderId", orderId,
                    "reservationId", "res-" + System.currentTimeMillis()
            ));
        }
    }

    @PostMapping("/inventory/release")
    public Map<String, Object> release(@RequestBody Map<String, Object> body) {
        List<Map<String, Object>> items = castItems(body.get("items"));
        String orderId = String.valueOf(body.getOrDefault("orderId", "ord-unknown"));

        for (Map<String, Object> item : items) {
            String shoeId = String.valueOf(item.getOrDefault("shoeId", ""));
            String size = String.valueOf(item.getOrDefault("size", "US 10"));
            int qty = ((Number) item.getOrDefault("quantity", 1)).intValue();
            jdbcTemplate.update(
                    "UPDATE inventory SET qty = qty + ?, reserved = CASE WHEN reserved >= ? THEN reserved - ? ELSE 0 END WHERE shoe_id = ? AND size = ?",
                    qty, qty, qty, shoeId, size
            );
        }

        return Map.of("released", true, "orderId", orderId, "count", items.size());
    }

    @PutMapping("/inventory/{sku}/restock")
    public ResponseEntity<Map<String, Object>> restock(@PathVariable String sku, @RequestBody Map<String, Object> body) {
        int addQty = ((Number) body.getOrDefault("quantity", 10)).intValue();
        int updated = jdbcTemplate.update("UPDATE inventory SET qty = qty + ? WHERE sku = ?", addQty, sku);
        if (updated == 0) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("error", "SKU not found: " + sku));
        }
        return ResponseEntity.ok(Map.of("sku", sku, "added", addQty));
    }

    @SuppressWarnings("unchecked")
    private List<Map<String, Object>> castItems(Object raw) {
        if (raw instanceof List<?> list) {
            List<Map<String, Object>> out = new ArrayList<>();
            for (Object entry : list) {
                if (entry instanceof Map<?, ?> map) {
                    out.add((Map<String, Object>) map);
                }
            }
            return out;
        }
        return Collections.emptyList();
    }
}
