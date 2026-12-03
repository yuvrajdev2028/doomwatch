package io.doomwatch.examples.inventory;

import jakarta.annotation.PostConstruct;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.List;

@SpringBootApplication
public class InventoryApplication {

    private final JdbcTemplate jdbcTemplate;

    public InventoryApplication(JdbcTemplate jdbcTemplate) {
        this.jdbcTemplate = jdbcTemplate;
    }

    public static void main(String[] args) {
        SpringApplication.run(InventoryApplication.class, args);
    }

    @PostConstruct
    public void seedInventory() {
        jdbcTemplate.execute("""
            CREATE TABLE IF NOT EXISTS inventory (
                sku VARCHAR(64) PRIMARY KEY,
                shoe_id VARCHAR(64) NOT NULL,
                size VARCHAR(16) NOT NULL,
                qty INT NOT NULL,
                reserved INT NOT NULL DEFAULT 0
            )
            """);

        Integer count = jdbcTemplate.queryForObject("SELECT COUNT(*) FROM inventory", Integer.class);
        if (count != null && count > 0) {
            return;
        }

        List<String> shoes = List.of(
                "air-stride-pro",
                "cloud-runner-x",
                "terra-trail-gtx",
                "velvet-court-88",
                "nitro-sprint-v2",
                "urban-low-classic",
                "apex-hoops-mid",
                "zen-slip-knit"
        );
        List<String> sizes = List.of("US 8", "US 9", "US 10", "US 11");

        for (String shoeId : shoes) {
            for (String size : sizes) {
                String sku = shoeId + "-" + size.replace(" ", "");
                // Make zen-slip-knit US 8 intentionally out-of-stock for testing 409 Conflict
                int qty = ("zen-slip-knit".equals(shoeId) && "US 8".equals(size)) ? 0 : 25;
                jdbcTemplate.update(
                        "INSERT INTO inventory (sku, shoe_id, size, qty, reserved) VALUES (?, ?, ?, ?, 0)",
                        sku, shoeId, size, qty
                );
            }
        }
    }
}
