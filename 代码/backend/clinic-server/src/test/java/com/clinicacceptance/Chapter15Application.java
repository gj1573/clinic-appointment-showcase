package com.clinicacceptance;

import com.clinic.ClinicApplication;
import com.clinic.service.ExpiryService;
import com.clinic.service.NotificationService;
import org.springframework.boot.SpringApplication;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;

/** 在隔离进程中独立执行两项任务，精确控制文件时钟和事务先后。 */
@Configuration(proxyBeanMethods = false)
@Import({Chapter04Application.class, Chapter15Application.Tasks.class})
public class Chapter15Application {
    public static void main(String[] args) {
        SpringApplication.run(new Class<?>[]{ClinicApplication.class, Chapter15Application.class}, args);
    }

    @RestController
    static class Tasks {
        private final NotificationService notifications;
        private final ExpiryService expiry;

        Tasks(NotificationService notifications, ExpiryService expiry) {
            this.notifications = notifications;
            this.expiry = expiry;
        }

        @PostMapping("/test/ch15/notify")
        void notifyDue() {
            notifications.sendDue();
        }

        @PostMapping("/test/ch15/expire")
        void expireDue() {
            expiry.scan();
        }
    }
}
