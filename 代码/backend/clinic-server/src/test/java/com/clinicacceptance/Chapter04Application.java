package com.clinicacceptance;

import com.clinic.ClinicApplication;
import com.clinic.model.SlotPeriod;
import org.springframework.boot.SpringApplication;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Primary;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneId;

/** 回归专用启动入口。用外部时钟文件模拟开诊前后，便于复现取消与接诊的边界。 */
@Configuration(proxyBeanMethods = false)
public class Chapter04Application {
    public static void main(String[] args) {
        SpringApplication.run(new Class<?>[]{ClinicApplication.class, Chapter04Application.class}, args);
    }

    @Bean
    @Primary
    Clock acceptanceClock() {
        // 作为首选 Clock 注入业务服务。每次读取文件，验收可在进程运行时切换医院时间。
        return new FileClock(Path.of(System.getenv("CLINIC_TEST_CLOCK_FILE")), SlotPeriod.HOSPITAL_ZONE);
    }

    private static final class FileClock extends Clock {
        private final Path file;
        private final ZoneId zone;

        private FileClock(Path file, ZoneId zone) {
            this.file = file;
            this.zone = zone;
        }

        @Override
        public ZoneId getZone() {
            return zone;
        }

        @Override
        public Clock withZone(ZoneId newZone) {
            return new FileClock(file, newZone);
        }

        @Override
        public Instant instant() {
            try {
                return OffsetDateTime.parse(Files.readString(file).trim()).toInstant();
            } catch (IOException exception) {
                throw new IllegalStateException("无法读取验收时钟 " + file, exception);
            }
        }
    }
}
