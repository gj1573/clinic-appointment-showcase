CREATE TABLE IF NOT EXISTS clinic_slot (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    doctor_id BIGINT NOT NULL,
    service_date DATE NOT NULL,
    period ENUM('AM', 'PM') NOT NULL,
    capacity INT NOT NULL,
    remaining INT NOT NULL,
    CONSTRAINT uq_clinic_slot_doctor_date_period UNIQUE (doctor_id, service_date, period),
    INDEX idx_clinic_slot_date (service_date, period, doctor_id),
    CONSTRAINT fk_clinic_slot_doctor FOREIGN KEY (doctor_id) REFERENCES staff (id),
    CONSTRAINT chk_clinic_slot_capacity CHECK (capacity > 0),
    CONSTRAINT chk_clinic_slot_remaining CHECK (remaining BETWEEN 0 AND capacity)
) ENGINE=InnoDB;
