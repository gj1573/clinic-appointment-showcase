-- 先执行 01–08。停机升级，旧取消只有患者主动取消一种来源，无法还原医院时钟的操作时间。
SET @ddl = IF(EXISTS(SELECT 1 FROM information_schema.columns
    WHERE table_schema=DATABASE() AND table_name='clinic_slot' AND column_name='status'),
    'SELECT 1', 'ALTER TABLE clinic_slot
    ADD status ENUM(''OPEN'',''SUSPENDED'') NOT NULL DEFAULT ''OPEN'',
    ADD suspended_by BIGINT NULL, ADD suspend_reason VARCHAR(500) NULL, ADD suspended_at DATETIME(6) NULL,
    ADD CONSTRAINT fk_suspend_admin FOREIGN KEY (suspended_by) REFERENCES staff(id)');
PREPARE change_schema FROM @ddl;
EXECUTE change_schema;
DEALLOCATE PREPARE change_schema;

SET @ddl = IF(EXISTS(SELECT 1 FROM information_schema.columns
    WHERE table_schema=DATABASE() AND table_name='appointment' AND column_name='cancelled_by'),
    'SELECT 1', 'ALTER TABLE appointment
    ADD cancelled_by ENUM(''PATIENT'',''ADMIN'') NULL,
    ADD cancel_reason VARCHAR(500) NULL, ADD cancelled_at DATETIME(6) NULL');
PREPARE change_schema FROM @ddl;
EXECUTE change_schema;
DEALLOCATE PREPARE change_schema;
UPDATE appointment SET cancelled_by='PATIENT' WHERE status='CANCELLED' AND cancelled_by IS NULL;

CREATE TABLE IF NOT EXISTS notification_event (
    id BIGINT PRIMARY KEY AUTO_INCREMENT,
    event VARCHAR(40) NOT NULL,
    slot_id BIGINT NOT NULL,
    appointment_id BIGINT NOT NULL,
    recipient_id BIGINT NOT NULL,
    content VARCHAR(800) NOT NULL,
    status ENUM('PENDING','FAILED','SENT') NOT NULL DEFAULT 'PENDING',
    attempts INT NOT NULL DEFAULT 0,
    last_error VARCHAR(200),
    created_at DATETIME(6) NOT NULL,
    next_retry_at DATETIME(6),
    UNIQUE KEY uq_event_recipient (event, appointment_id, recipient_id),
    INDEX idx_due (status, next_retry_at, id),
    INDEX idx_slot_event (slot_id, event, status),
    FOREIGN KEY (slot_id) REFERENCES clinic_slot(id),
    FOREIGN KEY (appointment_id) REFERENCES appointment(id),
    FOREIGN KEY (recipient_id) REFERENCES user_account(id)
) ENGINE=InnoDB;

-- 站内信直接以事件 ID 为主键。事件保存不可变的收件人、预约及正文快照。
CREATE TABLE IF NOT EXISTS notification (
    event_id BIGINT PRIMARY KEY,
    sent_at DATETIME(6) NOT NULL,
    FOREIGN KEY (event_id) REFERENCES notification_event(id)
) ENGINE=InnoDB;
