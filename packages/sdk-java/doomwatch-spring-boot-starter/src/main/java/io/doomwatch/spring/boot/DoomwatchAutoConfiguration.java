package io.doomwatch.spring.boot;

import io.doomwatch.Doomwatch;
import io.doomwatch.DoomwatchConfig;
import io.doomwatch.client.DoomwatchApacheHttpClientInterceptor;
import io.doomwatch.client.DoomwatchRestTemplateInterceptor;
import io.doomwatch.client.DoomwatchWebClientFilter;
import io.doomwatch.exporter.DoomwatchExporter;
import io.doomwatch.servlet.DoomwatchServletFilter;
import io.doomwatch.spring.DoomwatchDataSourceBeanPostProcessor;
import io.doomwatch.spring.DoomwatchHandlerInterceptor;
import jakarta.servlet.Filter;
import org.apache.hc.client5.http.classic.ExecChainHandler;
import org.springframework.beans.BeansException;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.config.BeanDefinition;
import org.springframework.beans.factory.config.BeanPostProcessor;
import org.springframework.boot.autoconfigure.AutoConfiguration;
import org.springframework.boot.autoconfigure.condition.ConditionalOnClass;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.web.client.RestTemplateCustomizer;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Role;
import org.springframework.core.Ordered;
import org.springframework.core.env.Environment;
import org.springframework.http.client.ClientHttpRequestInterceptor;
import org.springframework.web.client.RestTemplate;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

import javax.sql.DataSource;
import java.util.ArrayList;
import java.util.List;

/**
 * Spring Boot Auto-Configuration for zero-code Doomwatch tracing.
 */
@AutoConfiguration
@EnableConfigurationProperties(DoomwatchProperties.class)
@ConditionalOnProperty(prefix = "doomwatch", name = "enabled", havingValue = "true", matchIfMissing = true)
public class DoomwatchAutoConfiguration {

    @Bean
    @ConditionalOnMissingBean
    public DoomwatchConfig doomwatchConfig(DoomwatchProperties props, Environment env) {
        String effectiveServiceName = props.getServiceName();
        if (effectiveServiceName == null || effectiveServiceName.isBlank()) {
            effectiveServiceName = env.getProperty("spring.application.name", "spring-boot-service");
        }

        DoomwatchConfig.Builder builder = DoomwatchConfig.builder(effectiveServiceName)
                .collectorUrl(props.getCollectorUrl())
                .environment(props.getEnvironment())
                .maxBodyBytes(props.getMaxBodyBytes())
                .batchIntervalMs(props.getBatchIntervalMs())
                .batchSize(props.getBatchSize())
                .maxQueueCapacity(props.getMaxQueueCapacity())
                .instrumentDatabase(props.toDatabaseInstrumentationConfig())
                .debug(props.isDebug());

        for (String key : props.getRedactedKeys()) {
            builder.addRedactedKey(key);
        }
        return builder.build();
    }

    @Bean
    @ConditionalOnMissingBean
    public DoomwatchExporter doomwatchExporter(DoomwatchConfig config) {
        // Ensure static Doomwatch singleton is initialized without exposing Doomwatch.class
        // (which references optional MongoDB classes) as a Spring bean return type.
        Doomwatch.init(config);
        DoomwatchExporter exporter = new DoomwatchExporter(
                config.getCollectorUrl(),
                config.getBatchIntervalMs(),
                config.getBatchSize(),
                config.getMaxQueueCapacity(),
                2,
                config.isDebug()
        );
        exporter.start();
        return exporter;
    }

    @Configuration(proxyBeanMethods = false)
    @ConditionalOnClass(DataSource.class)
    static class DataSourceConfiguration {

        @Bean
        @ConditionalOnMissingBean(name = "doomwatchDataSourceBeanPostProcessor")
        @Role(BeanDefinition.ROLE_INFRASTRUCTURE)
        public static BeanPostProcessor doomwatchDataSourceBeanPostProcessor(
                ObjectProvider<DoomwatchConfig> configProvider,
                ObjectProvider<DoomwatchExporter> exporterProvider
        ) {
            return new BeanPostProcessor() {
                private volatile DoomwatchDataSourceBeanPostProcessor delegate;

                @Override
                public Object postProcessAfterInitialization(Object bean, String beanName) throws BeansException {
                    if (!(bean instanceof DataSource)) {
                        return bean;
                    }
                    if (delegate == null) {
                        DoomwatchConfig cfg = configProvider.getIfAvailable();
                        DoomwatchExporter exp = exporterProvider.getIfAvailable();
                        delegate = (cfg != null && exp != null)
                                ? new DoomwatchDataSourceBeanPostProcessor(cfg.getServiceName(), exp, cfg.getDatabaseConfig())
                                : new DoomwatchDataSourceBeanPostProcessor();
                    }
                    return delegate.postProcessAfterInitialization(bean, beanName);
                }
            };
        }
    }

    @Configuration(proxyBeanMethods = false)
    @ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
    @ConditionalOnClass(Filter.class)
    static class ServletWebConfiguration {

        @Bean
        @ConditionalOnMissingBean
        public DoomwatchServletFilter doomwatchServletFilter(
                DoomwatchConfig config,
                DoomwatchExporter exporter
        ) {
            return new DoomwatchServletFilter(
                    config.getServiceName(),
                    exporter,
                    config.getMaxBodyBytes(),
                    config.getRedactedKeys()
            );
        }

        @Bean
        @ConditionalOnMissingBean(name = "doomwatchServletFilterRegistration")
        public FilterRegistrationBean<DoomwatchServletFilter> doomwatchServletFilterRegistration(
                DoomwatchServletFilter filter
        ) {
            FilterRegistrationBean<DoomwatchServletFilter> registration = new FilterRegistrationBean<>(filter);
            registration.setOrder(Ordered.HIGHEST_PRECEDENCE + 10);
            registration.addUrlPatterns("/*");
            return registration;
        }
    }

    @Configuration(proxyBeanMethods = false)
    @ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
    @ConditionalOnClass({HandlerInterceptor.class, WebMvcConfigurer.class})
    static class WebMvcConfiguration {

        @Bean
        @ConditionalOnMissingBean
        public DoomwatchHandlerInterceptor doomwatchHandlerInterceptor(
                DoomwatchConfig config,
                DoomwatchExporter exporter
        ) {
            return new DoomwatchHandlerInterceptor(config.getServiceName(), exporter);
        }

        @Bean
        public WebMvcConfigurer doomwatchWebMvcConfigurer(DoomwatchHandlerInterceptor interceptor) {
            return new WebMvcConfigurer() {
                @Override
                public void addInterceptors(InterceptorRegistry registry) {
                    registry.addInterceptor(interceptor);
                }
            };
        }
    }

    @Configuration(proxyBeanMethods = false)
    @ConditionalOnClass(RestTemplate.class)
    static class RestTemplateConfiguration {

        @Bean
        @ConditionalOnMissingBean
        public DoomwatchRestTemplateInterceptor doomwatchRestTemplateInterceptor(
                DoomwatchConfig config,
                DoomwatchExporter exporter
        ) {
            return new DoomwatchRestTemplateInterceptor(
                    config.getServiceName(),
                    exporter,
                    config.getMaxBodyBytes(),
                    config.getRedactedKeys()
            );
        }

        @Bean
        public RestTemplateCustomizer doomwatchRestTemplateCustomizer(
                DoomwatchRestTemplateInterceptor interceptor
        ) {
            return restTemplate -> attachInterceptorIfAbsent(restTemplate, interceptor);
        }

        @Bean
        @Role(BeanDefinition.ROLE_INFRASTRUCTURE)
        public static BeanPostProcessor doomwatchRestTemplateBeanPostProcessor(
                ObjectProvider<DoomwatchRestTemplateInterceptor> interceptorProvider
        ) {
            return new BeanPostProcessor() {
                @Override
                public Object postProcessAfterInitialization(Object bean, String beanName) throws BeansException {
                    if (bean instanceof RestTemplate restTemplate) {
                        DoomwatchRestTemplateInterceptor interceptor = interceptorProvider.getIfAvailable();
                        if (interceptor != null) {
                            attachInterceptorIfAbsent(restTemplate, interceptor);
                        }
                    }
                    return bean;
                }
            };
        }

        private static void attachInterceptorIfAbsent(
                RestTemplate restTemplate,
                DoomwatchRestTemplateInterceptor interceptor
        ) {
            List<ClientHttpRequestInterceptor> interceptors = new ArrayList<>(restTemplate.getInterceptors());
            boolean alreadyRegistered = interceptors.stream()
                    .anyMatch(DoomwatchRestTemplateInterceptor.class::isInstance);
            if (!alreadyRegistered) {
                interceptors.add(0, interceptor);
                restTemplate.setInterceptors(interceptors);
            }
        }
    }

    @Configuration(proxyBeanMethods = false)
    @ConditionalOnClass(name = "org.springframework.web.reactive.function.client.WebClient$Builder")
    static class WebClientConfiguration {

        @Bean
        @Role(BeanDefinition.ROLE_INFRASTRUCTURE)
        public static BeanPostProcessor doomwatchWebClientBeanPostProcessor(
                ObjectProvider<DoomwatchConfig> configProvider,
                ObjectProvider<DoomwatchExporter> exporterProvider
        ) {
            return new BeanPostProcessor() {
                @Override
                public Object postProcessAfterInitialization(Object bean, String beanName) throws BeansException {
                    if (isWebClientBuilder(bean)) {
                        DoomwatchConfig cfg = configProvider.getIfAvailable();
                        DoomwatchExporter exp = exporterProvider.getIfAvailable();
                        if (cfg != null && exp != null) {
                            DoomwatchWebClientFilter.instrumentBuilder(
                                    bean,
                                    cfg.getServiceName(),
                                    exp,
                                    cfg.getMaxBodyBytes(),
                                    cfg.getRedactedKeys()
                            );
                        }
                    }
                    return bean;
                }
            };
        }

        private static boolean isWebClientBuilder(Object bean) {
            if (bean == null) return false;
            try {
                Class<?> builderClass = Class.forName(
                        "org.springframework.web.reactive.function.client.WebClient$Builder",
                        false,
                        bean.getClass().getClassLoader()
                );
                return builderClass.isInstance(bean);
            } catch (ClassNotFoundException e) {
                return false;
            }
        }
    }

    @Configuration(proxyBeanMethods = false)
    @ConditionalOnClass(ExecChainHandler.class)
    static class ApacheHttpClientConfiguration {

        @Bean
        @ConditionalOnMissingBean
        public DoomwatchApacheHttpClientInterceptor doomwatchApacheHttpClientInterceptor(
                DoomwatchConfig config,
                DoomwatchExporter exporter
        ) {
            return new DoomwatchApacheHttpClientInterceptor(
                    config.getServiceName(),
                    exporter,
                    config.getMaxBodyBytes(),
                    config.getRedactedKeys()
            );
        }
    }
}
