-- 在已有 01–07 结构的目标库执行。首次完整时段由应用首次启动时按医院 Clock 写入。
CREATE TABLE IF NOT EXISTS attendance_policy (
    id TINYINT PRIMARY KEY CHECK (id = 1),
    first_start DATETIME NOT NULL
) ENGINE=InnoDB;

SET @ddl = IF(EXISTS(SELECT 1 FROM information_schema.columns
    WHERE table_schema=DATABASE() AND table_name='clinic_slot' AND column_name='closed_at'),
    'SELECT 1', 'ALTER TABLE clinic_slot ADD closed_at DATETIME(6) NULL,
    ADD INDEX idx_slot_closing (closed_at, period, service_date, id)');
PREPARE change_schema FROM @ddl;
EXECUTE change_schema;
DEALLOCATE PREPARE change_schema;

SET @ddl = IF(EXISTS(SELECT 1 FROM information_schema.columns
    WHERE table_schema=DATABASE() AND table_name='appointment' AND column_name='attendance'),
    'SELECT 1', 'ALTER TABLE appointment
    ADD attendance ENUM(''NO_SHOW'', ''REVIEW_REQUIRED'', ''REVIEWED'') NULL,
    ADD reviewed_by BIGINT NULL, ADD reviewed_at DATETIME(6) NULL, ADD review_note VARCHAR(500) NULL,
    ADD CONSTRAINT fk_review_doctor FOREIGN KEY (reviewed_by) REFERENCES staff(id),
    ADD INDEX idx_slot_attendance (slot_id, status, attendance, id)');
PREPARE change_schema FROM @ddl;
EXECUTE change_schema;
DEALLOCATE PREPARE change_schema;
