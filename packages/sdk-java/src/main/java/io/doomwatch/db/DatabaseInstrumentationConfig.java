package io.doomwatch.db;

public class DatabaseInstrumentationConfig {

    private final boolean enabled;
    private final boolean mongodb;
    private final boolean postgres;
    private final boolean mysql;
    private final boolean redis;
    private final boolean memcached;
    private final int maxStatementBytes;

    private DatabaseInstrumentationConfig(Builder builder) {
        this.enabled = builder.enabled;
        this.mongodb = builder.mongodb;
        this.postgres = builder.postgres;
        this.mysql = builder.mysql;
        this.redis = builder.redis;
        this.memcached = builder.memcached;
        this.maxStatementBytes = builder.maxStatementBytes;
    }

    public static Builder builder() {
        return new Builder();
    }

    public static DatabaseInstrumentationConfig defaults() {
        return builder().build();
    }

    public static DatabaseInstrumentationConfig disabled() {
        return builder().enabled(false).build();
    }

    public boolean isEnabled() { return enabled; }
    public boolean isMongodb() { return enabled && mongodb; }
    public boolean isPostgres() { return enabled && postgres; }
    public boolean isMysql() { return enabled && mysql; }
    public boolean isRedis() { return enabled && redis; }
    public boolean isMemcached() { return enabled && memcached; }
    public int getMaxStatementBytes() { return maxStatementBytes; }

    public static class Builder {
        private boolean enabled = true;
        private boolean mongodb = true;
        private boolean postgres = true;
        private boolean mysql = true;
        private boolean redis = true;
        private boolean memcached = true;
        private int maxStatementBytes = 2048;

        public Builder enabled(boolean enabled) {
            this.enabled = enabled;
            return this;
        }

        public Builder mongodb(boolean mongodb) {
            this.mongodb = mongodb;
            return this;
        }

        public Builder postgres(boolean postgres) {
            this.postgres = postgres;
            return this;
        }

        public Builder mysql(boolean mysql) {
            this.mysql = mysql;
            return this;
        }

        public Builder redis(boolean redis) {
            this.redis = redis;
            return this;
        }

        public Builder memcached(boolean memcached) {
            this.memcached = memcached;
            return this;
        }

        public Builder maxStatementBytes(int maxStatementBytes) {
            if (maxStatementBytes > 0) {
                this.maxStatementBytes = maxStatementBytes;
            }
            return this;
        }

        public DatabaseInstrumentationConfig build() {
            return new DatabaseInstrumentationConfig(this);
        }
    }
}
