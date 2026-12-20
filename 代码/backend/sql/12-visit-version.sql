-- 已有队列从版本 0 开始。和队列修改共用排班行锁和事务。
SET @ddl = IF(EXISTS(SELECT 1 FROM information_schema.columns
    WHERE table_schema=DATABASE() AND table_name='clinic_slot' AND column_name='queue_version'),
    'SELECT 1', 'ALTER TABLE clinic_slot ADD queue_version BIGINT NOT NULL DEFAULT 0');
PREPARE change_schema FROM @ddl;
EXECUTE change_schema;
DEALLOCATE PREPARE change_schema;
