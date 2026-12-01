package io.doomwatch.spring.boot;

import io.doomwatch.Doomwatch;
import io.doomwatch.DoomwatchConfig;
import io.doomwatch.client.DoomwatchRestTemplateInterceptor;
import io.doomwatch.db.DoomwatchDataSource;
import io.doomwatch.exporter.DoomwatchExporter;
import io.doomwatch.servlet.DoomwatchServletFilter;
import io.doomwatch.spring.DoomwatchDataSourceBeanPostProcessor;
import io.doomwatch.spring.DoomwatchHandlerInterceptor;
import org.junit.jupiter.api.Test;
import org.springframework.boot.autoconfigure.AutoConfigurations;
import org.springframework.boot.test.context.runner.WebApplicationContextRunner;
import org.springframework.boot.web.client.RestTemplateCustomizer;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.client.RestTemplate;

import javax.sql.DataSource;
import java.lang.reflect.Proxy;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class DoomwatchAutoConfigurationTest {

    private final WebApplicationContextRunner contextRunner = new WebApplicationContextRunner()
            .withConfiguration(AutoConfigurations.of(DoomwatchAutoConfiguration.class));

    @Configuration
    static class UserAppBeans {
        @Bean
        RestTemplate restTemplate() {
            return new RestTemplate();
        }

        @Bean
        DataSource dataSource() {
            return (DataSource) Proxy.newProxyInstance(
                    getClass().getClassLoader(),
                    new Class<?>[]{DataSource.class},
                    (proxy, method, args) -> null
            );
        }
    }

    @Test
    void autoConfiguresAllBeansAndBindsApplicationProperties() {
        contextRunner
                .withUserConfiguration(UserAppBeans.class)
                .withPropertyValues(
                        "doomwatch.service-name=order-service",
                        "doomwatch.collector-url=http://localhost:4123",
                        "doomwatch.environment=staging",
                        "doomwatch.max-body-bytes=2048",
                        "doomwatch.redacted-keys[0]=ssn",
                        "doomwatch.database.redis=false"
                )
                .run(context -> {
                    assertTrue(context.containsBean("doomwatchConfig"));
                    assertTrue(context.containsBean("doomwatchExporter"));
                    assertNotNull(Doomwatch.getInstance());
                    assertTrue(context.containsBean("doomwatchServletFilterRegistration"));
                    assertTrue(context.containsBean("doomwatchHandlerInterceptor"));
                    assertTrue(context.containsBean("doomwatchRestTemplateCustomizer"));
                    assertTrue(context.containsBean("doomwatchDataSourceBeanPostProcessor"));

                    DoomwatchConfig cfg = context.getBean(DoomwatchConfig.class);
                    assertEquals("order-service", cfg.getServiceName());
                    assertEquals("http://localhost:4123", cfg.getCollectorUrl());
                    assertEquals("staging", cfg.getEnvironment());
                    assertEquals(2048, cfg.getMaxBodyBytes());
                    assertEquals(List.of("ssn"), cfg.getRedactedKeys());
                    assertTrue(cfg.getDatabaseConfig().isPostgres());
                    assertFalse(cfg.getDatabaseConfig().isRedis());

                    // Verify FilterRegistrationBean
                    FilterRegistrationBean<?> reg = context.getBean(
                            "doomwatchServletFilterRegistration", FilterRegistrationBean.class);
                    assertInstanceOf(DoomwatchServletFilter.class, reg.getFilter());

                    // Verify HandlerInterceptor & RestTemplateCustomizer
                    assertNotNull(context.getBean(DoomwatchHandlerInterceptor.class));
                    assertNotNull(context.getBean(RestTemplateCustomizer.class));

                    // Verify RestTemplate bean received DoomwatchRestTemplateInterceptor automatically
                    RestTemplate restTemplate = context.getBean(RestTemplate.class);
                    assertTrue(restTemplate.getInterceptors().stream()
                            .anyMatch(DoomwatchRestTemplateInterceptor.class::isInstance));

                    // Verify DataSource bean was wrapped with DoomwatchDataSource proxy
                    DataSource ds = context.getBean(DataSource.class);
                    assertInstanceOf(DoomwatchDataSource.class, ds);

                    // Clean shutdown of test exporter
                    context.getBean(DoomwatchExporter.class).shutdown();
                });
    }

    @Test
    void fallsBackToSpringApplicationNameWhenServiceNameOmitted() {
        contextRunner
                .withPropertyValues("spring.application.name=billing-api")
                .run(context -> {
                    DoomwatchConfig cfg = context.getBean(DoomwatchConfig.class);
                    assertEquals("billing-api", cfg.getServiceName());
                    context.getBean(DoomwatchExporter.class).shutdown();
                });
    }

    @Test
    void backsOffWhenDisabled() {
        contextRunner
                .withUserConfiguration(UserAppBeans.class)
                .withPropertyValues("doomwatch.enabled=false")
                .run(context -> {
                    assertEquals(0, context.getBeansOfType(Doomwatch.class).size());
                    assertEquals(0, context.getBeansOfType(DoomwatchServletFilter.class).size());
                    assertFalse(context.containsBean("doomwatchDataSourceBeanPostProcessor"));
                    DataSource ds = context.getBean(DataSource.class);
                    assertFalse(ds instanceof DoomwatchDataSource);
                });
    }

    @Test
    void leavesDataSourceUnwrappedWhenDatabaseInstrumentationDisabled() {
        contextRunner
                .withUserConfiguration(UserAppBeans.class)
                .withPropertyValues(
                        "doomwatch.service-name=order-service",
                        "doomwatch.database.enabled=false"
                )
                .run(context -> {
                    DataSource ds = context.getBean(DataSource.class);
                    assertFalse(ds instanceof DoomwatchDataSource);
                    context.getBean(DoomwatchExporter.class).shutdown();
                });
    }
}
