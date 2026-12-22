-- WAITING 不占号，OFFERED 通过唯一关联的预约占号。
CREATE TABLE IF NOT EXISTS waitlist_entry (
    id BIGINT PRIMARY KEY AUTO_INCREMENT,
    slot_id BIGINT NOT NULL,
    owner_user_id BIGINT NOT NULL,
    patient_id BIGINT NOT NULL,
    request_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    joined_at DATETIME(6) NOT NULL,
    status ENUM('WAITING','OFFERED','CONFIRMED','CANCELLED','EXPIRED') NOT NULL DEFAULT 'WAITING',
    appointment_id BIGINT NULL,
    waiting_patient_id BIGINT GENERATED ALWAYS AS (IF(status='WAITING', patient_id, NULL)) STORED,
    UNIQUE KEY uq_wait_request (owner_user_id, request_id),
    UNIQUE KEY uq_wait_patient (slot_id, waiting_patient_id),
    UNIQUE KEY uq_wait_offer (appointment_id),
    INDEX idx_wait_order (slot_id, status, joined_at, id),
    INDEX idx_wait_scan (status, slot_id),
    FOREIGN KEY (slot_id) REFERENCES clinic_slot(id),
    FOREIGN KEY (owner_user_id) REFERENCES user_account(id),
    FOREIGN KEY (patient_id) REFERENCES patient_profile(id),
    FOREIGN KEY (appointment_id) REFERENCES appointment(id)
) ENGINE=InnoDB;
