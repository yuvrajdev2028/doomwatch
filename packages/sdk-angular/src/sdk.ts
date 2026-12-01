import { generateSpanId, generateTraceId, Span } from '@doomwatch/core';
import { AngularSpanExporter } from './exporter.js';

export interface DoomwatchAngularConfig {
  serviceName: string;
  collectorUrl: string;
  propagateToUrls?: (string | RegExp)[];
  maxBodyBytes?: number;
  redactedKeys?: string[];
  batchIntervalMs?: number;
  batchSize?: number;
  debug?: boolean;
}

export class DoomwatchAngularSdk {
  private static instance: DoomwatchAngularSdk | null = null;
  private exporter: AngularSpanExporter;
  private config: Required<Omit<DoomwatchAngularConfig, 'redactedKeys'>> & {
    redactedKeys: string[];
  };
  private activeTraceId: string | null = null;

  private constructor(config: DoomwatchAngularConfig) {
    this.config = {
      serviceName: config.serviceName,
      collectorUrl: config.collectorUrl,
      propagateToUrls: config.propagateToUrls || [],
      maxBodyBytes: config.maxBodyBytes ?? 4096,
      redactedKeys: config.redactedKeys || [],
      batchIntervalMs: config.batchIntervalMs || 2000,
      batchSize: config.batchSize || 10,
      debug: Boolean(config.debug)
    };

    this.exporter = new AngularSpanExporter({
      collectorUrl: this.config.collectorUrl,
      batchIntervalMs: this.config.batchIntervalMs,
      batchSize: this.config.batchSize,
      debug: this.config.debug
    });
    this.exporter.start();

    if (this.config.debug) {
      console.log(
        `[Doomwatch Angular SDK] Initialized for '${this.config.serviceName}' -> ${this.config.collectorUrl}`
      );
    }
  }

  public static init(config: DoomwatchAngularConfig): DoomwatchAngularSdk {
    if (!DoomwatchAngularSdk.instance) {
      DoomwatchAngularSdk.instance = new DoomwatchAngularSdk(config);
    }
    return DoomwatchAngularSdk.instance;
  }

  public static getInstance(): DoomwatchAngularSdk {
    if (!DoomwatchAngularSdk.instance) {
      throw new Error(
        '[Doomwatch Angular SDK] Not initialized. Call DoomwatchAngularSdk.init(), DoomwatchAngularModule.forRoot(), or provideDoomwatch() first.'
      );
    }
    return DoomwatchAngularSdk.instance;
  }

  public static hasInstance(): boolean {
    return DoomwatchAngularSdk.instance !== null;
  }

  public static resetInstance(): void {
    if (DoomwatchAngularSdk.instance) {
      DoomwatchAngularSdk.instance.stop();
      DoomwatchAngularSdk.instance = null;
    }
  }

  public getConfig() {
    return this.config;
  }

  public getExporter(): AngularSpanExporter {
    return this.exporter;
  }

  /**
   * Starts a correlated frontend user action trace (e.g., "Checkout Submit").
   * Any Angular HttpClient calls made while active automatically inherit this trace ID.
   */
  public startUserInteraction(actionName: string): { traceId: string; end: (error?: Error) => void } {
    const traceId = generateTraceId();
    const spanId = generateSpanId();
    const startTime = Date.now();
    this.activeTraceId = traceId;

    return {
      traceId,
      end: (error?: Error) => {
        const endTime = Date.now();
        const span: Span = {
          trace_id: traceId,
          span_id: spanId,
          parent_span_id: null,
          service_name: this.config.serviceName,
          runtime: 'browser-angular',
          span_kind: 'INTERNAL',
          name: `UI: ${actionName}`,
          start_time_unix_ms: startTime,
          end_time_unix_ms: endTime,
          duration_ms: Math.max(0, endTime - startTime),
          error: error ? { name: error.name, message: error.message, stack: error.stack } : null
        };
        this.exporter.enqueue(span);
        if (this.activeTraceId === traceId) {
          this.activeTraceId = null;
        }
      }
    };
  }

  public getActiveTraceId(): string | null {
    return this.activeTraceId;
  }

  public async flush(): Promise<void> {
    await this.exporter.flush();
  }

  public stop(): void {
    this.exporter.stop();
  }
}
