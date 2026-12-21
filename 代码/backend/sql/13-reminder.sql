-- 停机升级，在原枚举末尾追加状态，保留事件、站内信和唯一键。
SET @ddl = IF(EXISTS(SELECT 1 FROM information_schema.columns
    WHERE table_schema=DATABASE() AND table_name='notification_event'
      AND column_name='status' AND column_type LIKE '%SKIPPED%'),
    'SELECT 1', 'ALTER TABLE notification_event MODIFY status
    ENUM(''PENDING'',''FAILED'',''SENT'',''SKIPPED'') NOT NULL DEFAULT ''PENDING''');
PREPARE change_schema FROM @ddl;
EXECUTE change_schema;
DEALLOCATE PREPARE change_schema;
