package io.doomwatch.spring;

import io.doomwatch.Doomwatch;
import io.doomwatch.db.DatabaseInstrumentationConfig;
import io.doomwatch.db.DoomwatchDataSource;
import io.doomwatch.exporter.DoomwatchExporter;
import org.springframework.beans.BeansException;
import org.springframework.beans.factory.config.BeanPostProcessor;

import javax.sql.DataSource;

/**
 * Spring BeanPostProcessor that automatically wraps any {@link DataSource} bean
 * with {@link DoomwatchDataSource} when database instrumentation is enabled.
 * Returns the raw bean untouched when disabled for zero runtime overhead.
 */
public class DoomwatchDataSourceBeanPostProcessor implements BeanPostProcessor {

    private final String serviceName;
    private final DoomwatchExporter exporter;
    private final DatabaseInstrumentationConfig dbConfig;

    public DoomwatchDataSourceBeanPostProcessor() {
        this.serviceName = null;
        this.exporter = null;
        this.dbConfig = null;
    }

    public DoomwatchDataSourceBeanPostProcessor(
            String serviceName,
            DoomwatchExporter exporter,
            DatabaseInstrumentationConfig dbConfig
    ) {
        this.serviceName = serviceName;
        this.exporter = exporter;
        this.dbConfig = dbConfig;
    }

    @Override
    public Object postProcessAfterInitialization(Object bean, String beanName) throws BeansException {
        if (!(bean instanceof DataSource)) {
            return bean;
        }

        if (serviceName != null && exporter != null) {
            if (dbConfig != null && (!dbConfig.isEnabled() || (!dbConfig.isPostgres() && !dbConfig.isMysql()))) {
                return bean;
            }
            return DoomwatchDataSource.wrap((DataSource) bean, serviceName, exporter, dbConfig);
        }

        return Doomwatch.wrapDataSource((DataSource) bean);
    }
}
