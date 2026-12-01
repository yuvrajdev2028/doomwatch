import { DoomwatchExporter } from '../exporter.js';

export interface DatabaseInstrumentationOptions {
  enabled?: boolean;            // Master toggle for DB/cache (default: true)
  mongodb?: boolean;            // Enable MongoDB / Mongoose auto-instrumentation (default: true)
  postgres?: boolean;           // Enable PostgreSQL (pg) auto-instrumentation (default: true)
  mysql?: boolean;              // Enable MySQL (mysql2) auto-instrumentation (default: true)
  prisma?: boolean;             // Enable Prisma ORM auto-instrumentation (default: true)
  redis?: boolean;              // Enable Redis (ioredis / node-redis) auto-instrumentation (default: true)
  memcached?: boolean;          // Enable Memcached (memcached / memjs) auto-instrumentation (default: true)
  maxStatementBytes?: number;   // Maximum statement byte length before truncation (default: 2048)
}

export interface DatabasePatchOptions {
  serviceName: string;
  exporter: DoomwatchExporter;
  config?: boolean | DatabaseInstrumentationOptions;
}
