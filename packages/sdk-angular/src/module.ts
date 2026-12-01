import { DoomwatchHttpInterceptor } from './interceptor.js';
import { DoomwatchAngularConfig, DoomwatchAngularSdk } from './sdk.js';

/**
 * Injection token identifier for Doomwatch configuration in Angular DI containers.
 */
export const DOOMWATCH_ANGULAR_CONFIG = 'DOOMWATCH_ANGULAR_CONFIG';

/**
 * Angular HTTP_INTERCEPTORS token compatible provider descriptor.
 */
export const ANGULAR_HTTP_INTERCEPTORS_TOKEN = 'HTTP_INTERCEPTORS';

export interface AngularProviderLike {
  provide: any;
  useValue?: any;
  useClass?: any;
  useFactory?: (...args: any[]) => any;
  deps?: any[];
  multi?: boolean;
}

export interface ModuleWithProvidersLike<T> {
  ngModule: T;
  providers: AngularProviderLike[];
}

/**
 * Standalone Angular provider helper for `ApplicationConfig.providers`:
 *
 * ```ts
 * export const appConfig: ApplicationConfig = {
 *   providers: [
 *     provideHttpClient(withInterceptors([doomwatchInterceptor])),
 *     ...provideDoomwatch({ serviceName: 'web-angular', collectorUrl: 'http://localhost:4000' })
 *   ]
 * };
 * ```
 */
export function provideDoomwatch(config: DoomwatchAngularConfig): AngularProviderLike[] {
  const sdk = DoomwatchAngularSdk.init(config);
  return [
    { provide: DOOMWATCH_ANGULAR_CONFIG, useValue: config },
    { provide: DoomwatchAngularSdk, useValue: sdk }
  ];
}

/**
 * Classic NgModule integration for Angular apps using `DoomwatchAngularModule.forRoot(...)`.
 */
export class DoomwatchAngularModule {
  static forRoot(
    config: DoomwatchAngularConfig,
    httpInterceptorsToken: any = ANGULAR_HTTP_INTERCEPTORS_TOKEN
  ): ModuleWithProvidersLike<typeof DoomwatchAngularModule> {
    const sdk = DoomwatchAngularSdk.init(config);
    return {
      ngModule: DoomwatchAngularModule,
      providers: [
        { provide: DOOMWATCH_ANGULAR_CONFIG, useValue: config },
        { provide: DoomwatchAngularSdk, useValue: sdk },
        {
          provide: httpInterceptorsToken,
          useFactory: () => new DoomwatchHttpInterceptor(config),
          multi: true
        }
      ]
    };
  }
}
