-- 停止旧服务后在 06 上执行。两个 ALTER 各自可重跑，旧叫号均属于第 1 轮。
SET @ddl = IF(EXISTS(
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = DATABASE() AND table_name = 'visit_queue'
      AND column_name = 'status' AND column_type LIKE '%MISSED%'
), 'SELECT 1', 'ALTER TABLE visit_queue
    MODIFY status ENUM(''WAITING'',''CALLED'',''IN_SERVICE'',''COMPLETED'',''MISSED'') NOT NULL');
PREPARE migration FROM @ddl;
EXECUTE migration;
DEALLOCATE PREPARE migration;

-- 保留医生外键。每条记录只有一种主体，两组唯一键分别约束医生和患者账号。
SET @ddl = IF(EXISTS(
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = DATABASE() AND table_name = 'call_request' AND column_name = 'round_no'
), 'SELECT 1', 'ALTER TABLE call_request
    DROP PRIMARY KEY,
    ADD id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    MODIFY doctor_id BIGINT NULL,
    ADD user_id BIGINT NULL,
    ADD round_no INT NOT NULL DEFAULT 1,
    ADD UNIQUE KEY uq_doctor_request (doctor_id, request_id),
    ADD UNIQUE KEY uq_user_request (user_id, request_id),
    ADD UNIQUE KEY uq_round_action (appointment_id, round_no, action),
    ADD FOREIGN KEY (user_id) REFERENCES user_account(id),
    ADD CONSTRAINT chk_call_actor CHECK ((doctor_id IS NULL) <> (user_id IS NULL))');
PREPARE migration FROM @ddl;
EXECUTE migration;
DEALLOCATE PREPARE migration;
