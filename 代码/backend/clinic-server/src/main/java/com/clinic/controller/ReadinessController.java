package com.clinic.controller;

import org.springframework.boot.availability.ApplicationAvailability;
import org.springframework.boot.availability.ReadinessState;
import org.springframework.dao.DataAccessException;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** 运行探针只返回状态码。Redis 中断时挂号仍可使用 MySQL。 */
@RestController
public class ReadinessController {
    private final ApplicationAvailability availability;
    private final JdbcTemplate jdbc;

    public ReadinessController(ApplicationAvailability availability, JdbcTemplate jdbc) {
        this.availability = availability;
        this.jdbc = jdbc;
    }

    @GetMapping("/ready")
    public ResponseEntity<Void> ready() {
        if (availability.getReadinessState() == ReadinessState.ACCEPTING_TRAFFIC) {
            try {
                jdbc.queryForList("SELECT expires_at FROM appointment LIMIT 0");
                jdbc.queryForList("SELECT queue_version FROM clinic_slot LIMIT 0");
                return ResponseEntity.ok().build();
            } catch (DataAccessException ignored) {
                // 禁止返回连接信息和数据库异常。
            }
        }
        return ResponseEntity.status(503).build();
    }
}
