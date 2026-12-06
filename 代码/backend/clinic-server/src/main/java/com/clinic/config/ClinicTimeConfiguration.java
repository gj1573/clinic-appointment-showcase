package com.clinic.config;

import com.clinic.model.SlotPeriod;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.time.Clock;

@Configuration
public class ClinicTimeConfiguration {
    @Bean
    Clock clinicClock() {
        return Clock.system(SlotPeriod.HOSPITAL_ZONE);
    }
}
