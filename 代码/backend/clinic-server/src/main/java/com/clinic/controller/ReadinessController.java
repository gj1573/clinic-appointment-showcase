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
                jdbc.queryForList("SELECT waiting_patient_id, appointment_id FROM waitlist_entry LIMIT 0");
                jdbc.queryForList("SELECT queue_version FROM clinic_slot LIMIT 0");
                if (!Boolean.TRUE.equals(jdbc.queryForObject("""
                        SELECT EXISTS(SELECT 1 FROM information_schema.columns
                          WHERE table_schema=DATABASE() AND table_name='notification_event'
                            AND column_name='status' AND column_type LIKE '%SKIPPED%')
                        """, Boolean.class))) return ResponseEntity.status(503).build();
                jdbc.queryForList("SELECT id, owner_user_id, request_id, source_appointment_id, target_slot_id, "
                        + "outcome, new_appointment_id, failure_code, failure_http, failure_message, decided_at, "
                        + "successful_source_id FROM appointment_reschedule LIMIT 0");
                if (!Boolean.TRUE.equals(jdbc.queryForObject("""
                        SELECT COUNT(DISTINCT cols)=3 FROM (
                          SELECT GROUP_CONCAT(column_name ORDER BY seq_in_index) cols
                          FROM information_schema.statistics
                          WHERE table_schema=DATABASE() AND table_name='appointment_reschedule'
                            AND non_unique=0 AND sub_part IS NULL
                          GROUP BY index_name
                        ) keys_found
                        WHERE cols IN ('owner_user_id,request_id','successful_source_id','new_appointment_id')
                        """, Boolean.class))) return ResponseEntity.status(503).build();
                return ResponseEntity.ok().build();
            } catch (DataAccessException ignored) {
                // 禁止返回连接信息和数据库异常。
            }
        }
        return ResponseEntity.status(503).build();
    }
}
