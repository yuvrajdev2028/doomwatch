package io.doomwatch.examples.payment;

import jakarta.annotation.PostConstruct;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.annotation.Bean;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.client.RestTemplate;

@SpringBootApplication
public class PaymentApplication {

    private final JdbcTemplate jdbcTemplate;

    public PaymentApplication(JdbcTemplate jdbcTemplate) {
        this.jdbcTemplate = jdbcTemplate;
    }

    public static void main(String[] args) {
        SpringApplication.run(PaymentApplication.class, args);
    }

    @Bean
    public RestTemplate restTemplate() {
        return new RestTemplate();
    }

    @PostConstruct
    public void initSchema() {
        jdbcTemplate.execute("""
            CREATE TABLE IF NOT EXISTS payments (
                transaction_id VARCHAR(64) PRIMARY KEY,
                order_id VARCHAR(64) NOT NULL,
                amount DOUBLE NOT NULL,
                currency VARCHAR(16) NOT NULL,
                status VARCHAR(32) NOT NULL,
                fraud_score INT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
            """);
    }
}
