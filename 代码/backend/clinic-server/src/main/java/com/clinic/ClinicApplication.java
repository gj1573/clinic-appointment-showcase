package com.clinic;

import org.mybatis.spring.annotation.MapperScan;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.scheduling.annotation.EnableScheduling;

/** 后端的 Spring Boot 启动入口。启动后发现 com.clinic 下的组件，并注册 MyBatis Mapper。 */
@SpringBootApplication
@EnableScheduling
@MapperScan("com.clinic.mapper")
public class ClinicApplication {
    public static void main(String[] args) {
        SpringApplication.run(ClinicApplication.class, args);
    }
}
