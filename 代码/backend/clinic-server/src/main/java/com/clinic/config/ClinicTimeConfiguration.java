package com.clinic.config;

import com.clinic.model.SlotPeriod;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.time.Clock;

/** 为排班、挂号和接诊提供可注入的医院时钟，测试启动器可用固定时间覆盖它。 */
@Configuration
public class ClinicTimeConfiguration {
    @Bean
    Clock clinicClock() {
        return Clock.system(SlotPeriod.HOSPITAL_ZONE);
    }
}
