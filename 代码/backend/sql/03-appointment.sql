-- 记录挂号人、实际就诊人、排班与状态。取消的预约保留历史记录。
CREATE TABLE IF NOT EXISTS appointment (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    owner_user_id BIGINT NOT NULL,
    patient_id BIGINT NOT NULL,
    slot_id BIGINT NOT NULL,
    status ENUM('BOOKED', 'CANCELLED', 'SEEN') NOT NULL,
    request_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
    -- 未取消时参与同排班就诊人的唯一约束。取消后变为 NULL，允许再次预约。
    active_patient_id BIGINT GENERATED ALWAYS AS (
        CASE WHEN status IN ('BOOKED', 'SEEN') THEN patient_id ELSE NULL END
    ) STORED,
    -- 同一登录账号的请求键唯一，支持客户端超时后重放。
    CONSTRAINT uq_appointment_owner_request UNIQUE (owner_user_id, request_id),
    CONSTRAINT uq_appointment_slot_active_patient UNIQUE (slot_id, active_patient_id),
    -- 索引列顺序与预约列表的过滤和排序对应，同一创建时间以 ID 决定顺序。
    INDEX idx_appointment_owner_created (owner_user_id, created_at DESC, id DESC),
    CONSTRAINT fk_appointment_owner FOREIGN KEY (owner_user_id) REFERENCES user_account (id),
    CONSTRAINT fk_appointment_patient FOREIGN KEY (patient_id) REFERENCES patient_profile (id),
    CONSTRAINT fk_appointment_slot FOREIGN KEY (slot_id) REFERENCES clinic_slot (id)
) ENGINE=InnoDB;
