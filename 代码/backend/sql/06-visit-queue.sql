-- 在 01–03 后执行。历史预约保留原状，不推断签到时间。
CREATE TABLE IF NOT EXISTS visit_queue (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    appointment_id BIGINT NOT NULL UNIQUE,
    slot_id BIGINT NOT NULL,
    queue_no INT NOT NULL,
    sort_seq BIGINT NOT NULL,
    round_no INT NOT NULL DEFAULT 1,
    status ENUM('WAITING','CALLED','IN_SERVICE','COMPLETED') NOT NULL,
    checked_in_at DATETIME(6) NOT NULL,
    called_at DATETIME(6),
    started_at DATETIME(6),
    completed_at DATETIME(6),
    current_slot BIGINT GENERATED ALWAYS AS (
        CASE WHEN status IN ('CALLED','IN_SERVICE') THEN slot_id END
    ) STORED,
    UNIQUE KEY uq_queue_current (current_slot),
    UNIQUE KEY uq_queue_number (slot_id, queue_no),
    INDEX idx_queue_head (slot_id, status, sort_seq, id),
    FOREIGN KEY (appointment_id) REFERENCES appointment (id),
    FOREIGN KEY (slot_id) REFERENCES clinic_slot (id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS call_request (
    doctor_id BIGINT NOT NULL,
    request_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    action VARCHAR(24) NOT NULL,
    slot_id BIGINT NOT NULL,
    appointment_id BIGINT NOT NULL,
    created_at DATETIME(6) NOT NULL,
    PRIMARY KEY (doctor_id, request_id),
    FOREIGN KEY (doctor_id) REFERENCES staff (id),
    FOREIGN KEY (slot_id) REFERENCES clinic_slot (id),
    FOREIGN KEY (appointment_id) REFERENCES appointment (id)
) ENGINE=InnoDB;
