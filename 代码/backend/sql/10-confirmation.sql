-- 停机执行。单个原子 ALTER 保留两个唯一索引及外键，重建 STORED 生成列和对应索引。
-- 可在 03 的副本单独试迁移。启动新版应用前还需完成 06–09。
SET @ddl = IF(EXISTS(SELECT 1 FROM information_schema.columns
    WHERE table_schema=DATABASE() AND table_name='appointment' AND column_name='expires_at'),
    'SELECT 1', 'ALTER TABLE appointment
    MODIFY status ENUM(''BOOKED'',''CANCELLED'',''SEEN'',''PENDING'',''EXPIRED'') NOT NULL,
    ADD expires_at DATETIME(6) NULL,
    MODIFY active_patient_id BIGINT GENERATED ALWAYS AS (
        CASE WHEN status IN (''PENDING'',''BOOKED'',''SEEN'') THEN patient_id ELSE NULL END
    ) STORED,
    ADD INDEX idx_appointment_expiry (status, expires_at, id),
    ADD CONSTRAINT chk_pending_deadline CHECK (status <> ''PENDING'' OR expires_at IS NOT NULL)');
PREPARE change_schema FROM @ddl;
EXECUTE change_schema;
DEALLOCATE PREPARE change_schema;
