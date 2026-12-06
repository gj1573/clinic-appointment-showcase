package com.clinic.service;

import com.clinic.auth.AuthProperties;
import com.clinic.mapper.StaffMapper;
import com.clinic.model.StaffRole;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;

/** 启用演示模式时，在应用启动后创建管理员和两名医生的虚构账号。 */
@Component
@ConditionalOnProperty(prefix = "clinic.auth", name = "demo-enabled", havingValue = "true")
public class DemoStaffInitializer implements ApplicationRunner {
    private final AuthProperties properties;
    private final StaffMapper staff;
    private final BCryptPasswordEncoder passwords;

    public DemoStaffInitializer(AuthProperties properties, StaffMapper staff, BCryptPasswordEncoder passwords) {
        this.properties = properties;
        this.staff = staff;
        this.passwords = passwords;
    }

    @Override
    @Transactional
    public void run(ApplicationArguments args) {
        String password = properties.demoPassword();
        if (password.isBlank() || password.length() < 12 || password.getBytes(StandardCharsets.UTF_8).length > 72) {
            throw new IllegalStateException("启用演示模式时须设置 CLINIC_DEMO_PASSWORD，至少 12 字符且最多 72 字节");
        }
        // 传给 Mapper 的是 BCrypt 哈希。整个初始化处于同一事务内。
        staff.seedDemo("admin", passwords.encode(password), StaffRole.ADMIN, "门诊管理员", null);
        staff.seedDemo("doctor-a", passwords.encode(password), StaffRole.DOCTOR, "林医生", "内科");
        staff.seedDemo("doctor-b", passwords.encode(password), StaffRole.DOCTOR, "陈医生", "外科");
    }
}
