-- 一个账号的一次确认只追加一个终态。失败时允许目标不存在。
CREATE TABLE IF NOT EXISTS appointment_reschedule (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    owner_user_id BIGINT NOT NULL,
    request_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    source_appointment_id BIGINT NOT NULL,
    target_slot_id BIGINT NOT NULL,
    outcome ENUM('SUCCEEDED','REJECTED') NOT NULL,
    new_appointment_id BIGINT NULL,
    failure_code VARCHAR(40) NULL,
    failure_http SMALLINT NULL,
    failure_message VARCHAR(200) NULL,
    decided_at DATETIME(6) NOT NULL,
    successful_source_id BIGINT GENERATED ALWAYS AS
        (IF(outcome='SUCCEEDED', source_appointment_id, NULL)) STORED,
    UNIQUE KEY uq_res_key(owner_user_id, request_id),
    UNIQUE KEY uq_res_source(successful_source_id),
    UNIQUE KEY uq_res_new(new_appointment_id),
    INDEX idx_res_history(owner_user_id, outcome, decided_at DESC, id DESC),
    INDEX idx_res_source(source_appointment_id),
    FOREIGN KEY (owner_user_id) REFERENCES user_account(id),
    FOREIGN KEY (source_appointment_id) REFERENCES appointment(id),
    FOREIGN KEY (new_appointment_id) REFERENCES appointment(id),
    CHECK (target_slot_id > 0),
    CHECK ((outcome='SUCCEEDED' AND new_appointment_id IS NOT NULL AND new_appointment_id<>source_appointment_id
             AND failure_http IS NULL AND failure_code IS NULL AND failure_message IS NULL)
        OR (outcome='REJECTED' AND new_appointment_id IS NULL AND failure_http IS NOT NULL AND failure_http IN (404,409)
             AND failure_code IS NOT NULL AND CHAR_LENGTH(failure_code)>0
             AND failure_message IS NOT NULL AND CHAR_LENGTH(failure_message)>0))
) ENGINE=InnoDB;

-- 防止已有同名表使迁移静默跳过。发现结构漂移立即停止，不删除或覆盖原表。
SET @res_valid = (
  SELECT COUNT(*)=12 AND SUM(CASE
    WHEN column_name='id' THEN column_type='bigint' AND extra='auto_increment' AND column_key='PRI'
    WHEN column_name IN ('owner_user_id','source_appointment_id','target_slot_id') THEN column_type='bigint' AND is_nullable='NO'
    WHEN column_name='request_id' THEN column_type='char(36)' AND collation_name='ascii_bin' AND is_nullable='NO'
    WHEN column_name='outcome' THEN column_type='enum(''SUCCEEDED'',''REJECTED'')' AND is_nullable='NO'
    WHEN column_name='successful_source_id' THEN column_type='bigint' AND extra='STORED GENERATED' AND generation_expression LIKE '%source_appointment_id%'
    WHEN column_name='new_appointment_id' THEN column_type='bigint' AND is_nullable='YES'
    WHEN column_name='failure_code' THEN column_type='varchar(40)' AND is_nullable='YES'
    WHEN column_name='failure_message' THEN column_type='varchar(200)' AND is_nullable='YES'
    WHEN column_name='failure_http' THEN column_type='smallint' AND is_nullable='YES'
    WHEN column_name='decided_at' THEN column_type='datetime(6)' AND is_nullable='NO'
    ELSE 0 END)=12
  FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='appointment_reschedule'
) AND (
  SELECT COUNT(*)=5 FROM (
    SELECT index_name, non_unique, GROUP_CONCAT(column_name ORDER BY seq_in_index) cols,
           GROUP_CONCAT(collation ORDER BY seq_in_index) directions
    FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='appointment_reschedule'
    GROUP BY index_name,non_unique
  ) indexes_found WHERE (non_unique=0 AND cols IN ('owner_user_id,request_id','new_appointment_id','successful_source_id'))
    OR (non_unique=1 AND (cols='source_appointment_id' OR (cols='owner_user_id,outcome,decided_at,id' AND directions='A,A,D,D')))
) AND (
  SELECT COUNT(*)=3 FROM information_schema.key_column_usage
  WHERE table_schema=DATABASE() AND table_name='appointment_reschedule' AND referenced_column_name='id'
    AND ((column_name='owner_user_id' AND referenced_table_name='user_account')
      OR (column_name IN ('source_appointment_id','new_appointment_id') AND referenced_table_name='appointment'))
) AND (
  SELECT COUNT(*)=2 FROM information_schema.table_constraints
  WHERE table_schema=DATABASE() AND table_name='appointment_reschedule' AND constraint_type='CHECK' AND enforced='YES'
);
SET @res_check = IF(@res_valid,'SELECT 1','SELECT * FROM invalid_appointment_reschedule_schema');
PREPARE res_check FROM @res_check;
EXECUTE res_check;
DEALLOCATE PREPARE res_check;
