CREATE TABLE IF NOT EXISTS appointment (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    owner_user_id BIGINT NOT NULL,
    patient_id BIGINT NOT NULL,
    slot_id BIGINT NOT NULL,
    status ENUM('BOOKED', 'CANCELLED', 'SEEN') NOT NULL,
    request_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
    active_patient_id BIGINT GENERATED ALWAYS AS (
        CASE WHEN status IN ('BOOKED', 'SEEN') THEN patient_id ELSE NULL END
    ) STORED,
    CONSTRAINT uq_appointment_owner_request UNIQUE (owner_user_id, request_id),
    CONSTRAINT uq_appointment_slot_active_patient UNIQUE (slot_id, active_patient_id),
    INDEX idx_appointment_owner_created (owner_user_id, created_at DESC, id DESC),
    CONSTRAINT fk_appointment_owner FOREIGN KEY (owner_user_id) REFERENCES user_account (id),
    CONSTRAINT fk_appointment_patient FOREIGN KEY (patient_id) REFERENCES patient_profile (id),
    CONSTRAINT fk_appointment_slot FOREIGN KEY (slot_id) REFERENCES clinic_slot (id)
) ENGINE=InnoDB;
