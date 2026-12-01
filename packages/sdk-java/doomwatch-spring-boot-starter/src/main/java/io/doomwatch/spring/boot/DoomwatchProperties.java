package io.doomwatch.spring.boot;

import io.doomwatch.db.DatabaseInstrumentationConfig;
import org.springframework.boot.context.properties.ConfigurationProperties;

import java.util.ArrayList;
import java.util.List;

/**
 * Configuration properties for Doomwatch Spring Boot auto-configuration ({@code doomwatch.*}).
 */
@ConfigurationProperties(prefix = "doomwatch")
public class DoomwatchProperties {

    private boolean enabled = true;
    private String serviceName;
    private String collectorUrl = "http://localhost:4000";
    private String environment = "development";
    private int maxBodyBytes = 4096;
    private int batchIntervalMs = 1000;
    private int batchSize = 50;
    private int maxQueueCapacity = 5000;
    private List<String> redactedKeys = new ArrayList<>();
    private boolean debug = false;
    private Database database = new Database();

    public boolean isEnabled() { return enabled; }
    public void setEnabled(boolean enabled) { this.enabled = enabled; }

    public String getServiceName() { return serviceName; }
    public void setServiceName(String serviceName) { this.serviceName = serviceName; }

    public String getCollectorUrl() { return collectorUrl; }
    public void setCollectorUrl(String collectorUrl) { this.collectorUrl = collectorUrl; }

    public String getEnvironment() { return environment; }
    public void setEnvironment(String environment) { this.environment = environment; }

    public int getMaxBodyBytes() { return maxBodyBytes; }
    public void setMaxBodyBytes(int maxBodyBytes) { this.maxBodyBytes = maxBodyBytes; }

    public int getBatchIntervalMs() { return batchIntervalMs; }
    public void setBatchIntervalMs(int batchIntervalMs) { this.batchIntervalMs = batchIntervalMs; }

    public int getBatchSize() { return batchSize; }
    public void setBatchSize(int batchSize) { this.batchSize = batchSize; }

    public int getMaxQueueCapacity() { return maxQueueCapacity; }
    public void setMaxQueueCapacity(int maxQueueCapacity) { this.maxQueueCapacity = maxQueueCapacity; }

    public List<String> getRedactedKeys() { return redactedKeys; }
    public void setRedactedKeys(List<String> redactedKeys) {
        this.redactedKeys = redactedKeys != null ? redactedKeys : new ArrayList<>();
    }

    public boolean isDebug() { return debug; }
    public void setDebug(boolean debug) { this.debug = debug; }

    public Database getDatabase() { return database; }
    public void setDatabase(Database database) {
        this.database = database != null ? database : new Database();
    }

    public DatabaseInstrumentationConfig toDatabaseInstrumentationConfig() {
        return DatabaseInstrumentationConfig.builder()
                .enabled(database.isEnabled())
                .postgres(database.isPostgres())
                .mysql(database.isMysql())
                .mongodb(database.isMongodb())
                .redis(database.isRedis())
                .memcached(database.isMemcached())
                .maxStatementBytes(database.getMaxStatementBytes())
                .build();
    }

    public static class Database {
        private boolean enabled = true;
        private boolean postgres = true;
        private boolean mysql = true;
        private boolean mongodb = true;
        private boolean redis = true;
        private boolean memcached = true;
        private int maxStatementBytes = 2048;

        public boolean isEnabled() { return enabled; }
        public void setEnabled(boolean enabled) { this.enabled = enabled; }

        public boolean isPostgres() { return postgres; }
        public void setPostgres(boolean postgres) { this.postgres = postgres; }

        public boolean isMysql() { return mysql; }
        public void setMysql(boolean mysql) { this.mysql = mysql; }

        public boolean isMongodb() { return mongodb; }
        public void setMongodb(boolean mongodb) { this.mongodb = mongodb; }

        public boolean isRedis() { return redis; }
        public void setRedis(boolean redis) { this.redis = redis; }

        public boolean isMemcached() { return memcached; }
        public void setMemcached(boolean memcached) { this.memcached = memcached; }

        public int getMaxStatementBytes() { return maxStatementBytes; }
        public void setMaxStatementBytes(int maxStatementBytes) { this.maxStatementBytes = maxStatementBytes; }
    }
}
